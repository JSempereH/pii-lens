import {
  containsWord,
  MAX_OCR_PAGES,
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  type LoadedDocument,
  type RedactionEdit,
  type RedactionResult,
} from "../documents";
import type { OcrPage } from "../ocr/types";
import {
  buildDocumentText,
  rectsForRanges,
  type OcrInput,
  type OcrPageRef,
  type RawItem,
  type Rect,
} from "./geometry";
import { PdfCopyError, PdfSource } from "./copy";
import { readDrawnPage, type DrawnPage, type PageOps } from "./glyphs";
import { pictureArea, wordsInside } from "./images";
import { collectGlyphWidths, drawnText, restoreWordGaps, type FontMetrics } from "./metrics";
import { ocrRects } from "./overlay";
import { writePdf, type ImagePage, type KeptPage } from "./writer";

/** The slice of pdf.js we use, so tests can inject the legacy Node build. */
export interface PdfJs {
  /** Operator codes. Without them glyph widths are estimated instead of read. */
  readonly OPS?: PageOps;
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean; useSystemFonts?: boolean }): {
    promise: Promise<PdfDocument>;
    destroy(): Promise<void>;
  };
}
export interface PdfDocument {
  readonly numPages: number;
  getPage(n: number): Promise<PdfPage>;
  getMetadata(): Promise<{ info: Record<string, unknown> }>;
}
/** A document plus a way to release it (pdf.js frees documents through their loading task). */
type Opened = PdfDocument & { close(): Promise<void> };
export interface PdfPage {
  readonly view: readonly number[];
  getTextContent(): Promise<{
    items: readonly unknown[];
    styles?: Record<string, { fontFamily?: string }>;
  }>;
  getViewport(o: { scale: number }): PdfViewport;
  render(o: { canvas: object; viewport: PdfViewport }): { promise: Promise<void> };
  cleanup(): void;
  /** What pdf.js draws, glyph by glyph. Used for the real width of each character. */
  getOperatorList?(): Promise<{ fnArray: readonly number[]; argsArray: readonly unknown[] }>;
  /** Form fields and annotations, with the text their appearance draws. */
  getAnnotations?(): Promise<readonly unknown[]>;
  /** Fonts and other shared objects, filled in by `getOperatorList`. */
  readonly commonObjs?: { has(name: string): boolean; get(name: string): unknown };
}
export interface PdfViewport {
  readonly width: number;
  readonly height: number;
  /** Maps PDF user space to canvas pixels: [a, b, c, d, e, f]. */
  readonly transform: readonly number[];
}

export class PdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfError";
  }
}

const MIME = "application/pdf";

function isTextItem(x: unknown): x is RawItem {
  return typeof x === "object" && x !== null && "str" in x && "transform" in x;
}

async function open(pdfjs: PdfJs, bytes: Uint8Array): Promise<Opened> {
  try {
    // pdf.js transfers the buffer to its worker, so always hand it a copy.
    const task = pdfjs.getDocument({
      data: bytes.slice(),
      isEvalSupported: false,
      useSystemFonts: true,
    });
    const doc = await task.promise;
    return Object.assign(doc, { close: () => task.destroy() });
  } catch {
    throw new PdfError("This is not a readable PDF (it may be damaged or password protected).");
  }
}

interface AnnotationData {
  readonly subtype?: unknown;
  readonly rect?: unknown;
  readonly textContent?: unknown;
  readonly fieldType?: unknown;
  readonly fieldValue?: unknown;
}

/**
 * Text that form fields and annotations draw on the page. pdf.js renders them into the page
 * image but leaves them out of the page text, so without this a filled-in form field would be
 * neither analysed nor covered. Each becomes one item that covers its whole area.
 */
async function annotationItems(page: PdfPage): Promise<RawItem[]> {
  if (!page.getAnnotations) return [];
  let annotations: readonly unknown[];
  try {
    annotations = await page.getAnnotations();
  } catch {
    return [];
  }
  const items: RawItem[] = [];
  for (const raw of annotations) {
    if (typeof raw !== "object" || raw === null) continue;
    const a = raw as AnnotationData;
    if (a.subtype === "Popup") continue; // its text belongs to its parent and is not drawn
    const r = a.rect;
    if (!Array.isArray(r) || r.length < 4 || !r.every((v) => typeof v === "number")) continue;
    const [x0, y0, x1, y1] = r;
    // What the appearance draws, else the field value (a field without an appearance).
    const lines = Array.isArray(a.textContent)
      ? a.textContent.filter((t): t is string => typeof t === "string")
      : [];
    if (lines.length === 0 && a.subtype === "Widget") {
      if (typeof a.fieldValue === "string") lines.push(a.fieldValue);
      else if (Array.isArray(a.fieldValue))
        lines.push(...a.fieldValue.filter((t): t is string => typeof t === "string"));
    }
    const str = lines.join("\n").trim();
    if (str === "" || a.fieldType === "Btn") continue;
    const left = Math.min(x0 ?? 0, x1 ?? 0);
    const bottom = Math.min(y0 ?? 0, y1 ?? 0);
    const width = Math.abs((x1 ?? 0) - (x0 ?? 0));
    const height = Math.abs((y1 ?? 0) - (y0 ?? 0));
    if (width <= 0 || height <= 0) continue;
    items.push({
      str,
      transform: [height, 0, 0, height, left, bottom],
      width,
      height,
      hasEOL: true,
      whole: true,
    });
  }
  return items;
}

/** A font's glyph-to-text-space factor (fontMatrix[0]), when pdf.js has loaded it. */
function fontScale(page: PdfPage, name: string): number | undefined {
  try {
    if (!page.commonObjs?.has(name)) return undefined;
    const font = page.commonObjs.get(name) as { fontMatrix?: unknown; vertical?: unknown } | null;
    if (!font || font.vertical === true) return undefined;
    const m = font.fontMatrix;
    return Array.isArray(m) && typeof m[0] === "number" ? m[0] : 0.001;
  } catch {
    return undefined;
  }
}

/** The text of every page and, with `ops`, what each page with text draws and where. */
async function readItems(
  doc: PdfDocument,
  ops?: PageOps,
): Promise<{ pages: RawItem[][]; metrics: FontMetrics; drawn: (DrawnPage | undefined)[] }> {
  const pages: RawItem[][] = [];
  const drawn: (DrawnPage | undefined)[] = [];
  const metrics: FontMetrics = new Map();
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let items = content.items.filter(isTextItem);
    // Real glyph widths. Only worth the extra parse on pages with text; any failure just
    // leaves the estimate in place.
    if (ops && page.getOperatorList && items.some((it) => it.str.trim() !== "")) {
      try {
        const list = await page.getOperatorList();
        const scaleOf = (f: string): number | undefined => fontScale(page, f);
        drawn[n - 1] = readDrawnPage(list.fnArray, list.argsArray, ops, scaleOf);
        collectGlyphWidths(list.fnArray, list.argsArray, ops, scaleOf, metrics);
        items = restoreWordGaps(items, drawnText(list.fnArray, list.argsArray, ops));
      } catch {
        // keep the estimate
      }
    }
    pages.push([
      ...items.map((it) => {
        const family = content.styles?.[it.fontName ?? ""]?.fontFamily;
        return family === undefined ? it : { ...it, fontFamily: family };
      }),
      ...(await annotationItems(page)),
    ]);
    page.cleanup();
  }
  return { pages, metrics, drawn };
}

/** Checks the OUTPUT: it must have no text layer at all and no document metadata. */
export async function verifyImageOnly(
  pdfjs: PdfJs,
  bytes: Uint8Array,
): Promise<{ ok: boolean; message: string }> {
  const doc = await open(pdfjs, bytes);
  try {
    let items = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      items += (await page.getTextContent()).items.filter(isTextItem).length;
      page.cleanup();
    }
    const info = (await doc.getMetadata()).info;
    const personal = ["Title", "Author", "Subject", "Keywords", "Creator"].filter(
      (k) => typeof info[k] === "string" && info[k] !== "",
    );
    if (items > 0)
      return {
        ok: false,
        message: `The output still has ${String(items)} text item(s). Do not share it.`,
      };
    if (personal.length > 0)
      return {
        ok: false,
        message: `The output still has metadata (${personal.join(", ")}). Do not share it.`,
      };
    return {
      ok: true,
      message:
        "Verified: the output has no text layer and no document metadata, so masked values cannot be copied or searched.",
    };
  } finally {
    await doc.close();
  }
}

/** Renders a page, or one area of it, and runs OCR. Injected so tests need no browser. */
export interface PageReader {
  /**
   * `area` is in PDF user space; without it the whole page is read. Word boxes are always in the
   * pixels of the whole page rendered at `scale`.
   */
  read(
    page: PdfPage,
    signal?: AbortSignal,
    area?: Rect,
  ): Promise<{ readonly page: OcrPage; readonly scale: number }>;
}

export interface LoadOptions {
  readonly reader?: PageReader;
  /** Called with a short status line while a long step runs. */
  readonly onProgress?: (message: string) => void;
  readonly signal?: AbortSignal;
  /** Scanned pages read at the same time. Default 1. */
  readonly concurrency?: number;
}

export interface Rasterizer {
  /** Renders a page with black boxes drawn over `rects` and returns JPEG bytes. */
  rasterize(page: PdfPage, rects: readonly Rect[]): Promise<ImagePage>;
}

/** Text runs with positions, for tests and for the loader. */
export async function extractRuns(pdfjs: PdfJs, bytes: Uint8Array) {
  const doc = await open(pdfjs, bytes);
  try {
    const { pages, metrics, drawn } = await readItems(doc, pdfjs.OPS);
    return buildDocumentText(pages, new Map(), metrics, drawn);
  } finally {
    await doc.close();
  }
}

export async function loadPdfWith(
  pdfjs: PdfJs,
  rasterizer: Rasterizer,
  name: string,
  bytes: Uint8Array,
  options: LoadOptions = {},
): Promise<LoadedDocument> {
  if (bytes.byteLength > MAX_PDF_BYTES) throw new PdfError("The file is larger than 100 MB.");
  const doc = await open(pdfjs, bytes);
  try {
    if (doc.numPages > MAX_PDF_PAGES)
      throw new PdfError(`The PDF has more than ${String(MAX_PDF_PAGES)} pages.`);
    const { pages, metrics, drawn } = await readItems(doc, pdfjs.OPS);
    // A page whose text layer is empty is a scan, even when it has form fields on top.
    const empty = pages.flatMap((p, i) =>
      p.every((it) => it.whole === true || it.str.trim() === "") ? [i + 1] : [],
    );

    // Pages with text can still hold a scan or a photo: a scanned letter with a digital stamp, a
    // report with a picture of an identity card. Their text layer says nothing about those.
    const pictures = new Map<number, Rect>();
    for (const [i, d] of drawn.entries()) {
      if (!d || empty.includes(i + 1)) continue;
      const page = await doc.getPage(i + 1);
      const area = pictureArea(i, d, page.view);
      if (area) pictures.set(i + 1, area);
    }

    // Pages with no text layer are scans. Read them with OCR when a reader is available.
    const ocr = new Map<number, OcrInput>();
    const toRead = options.reader
      ? [...empty, ...pictures.keys()].slice(0, MAX_OCR_PAGES).sort((a, b) => a - b)
      : [];
    let done = 0;
    const what = (n: number): string =>
      `${pictures.size > 0 ? "page" : "scanned page"}${n === 1 ? "" : "s"}${pictures.size > 0 ? " with scans or pictures" : ""} with OCR…`;
    const readPage = async (n: number): Promise<void> => {
      options.signal?.throwIfAborted();
      const page = await doc.getPage(n);
      try {
        const area = pictures.get(n);
        const read = await options.reader?.read(page, options.signal, area);
        if (read) {
          // The viewport's own matrix, so that page rotation and crop box are taken into account.
          const { transform } = page.getViewport({ scale: read.scale });
          const words = area
            ? wordsInside(read.page.words, transform, drawn[n - 1]?.images ?? [])
            : read.page.words;
          ocr.set(n - 1, { words, transform });
        }
      } finally {
        page.cleanup();
      }
      done++;
      options.onProgress?.(
        `Read ${String(done)} of ${String(toRead.length)} ${what(toRead.length)}`,
      );
    };
    if (toRead.length > 0)
      options.onProgress?.(`Reading ${String(toRead.length)} ${what(toRead.length)}`);
    // A small pool: pages are independent, and the engine queues them if it has fewer workers.
    const queue = [...toRead];
    await Promise.all(
      Array.from(
        { length: Math.max(1, Math.min(options.concurrency ?? 1, queue.length)) },
        async () => {
          for (let n = queue.shift(); n !== undefined; n = queue.shift()) await readPage(n);
        },
      ),
    );
    const { text, runs, ocrPages } = buildDocumentText(pages, ocr, metrics, drawn);
    const notices = [
      "The output is rebuilt as page images with solid black boxes, so its text cannot be selected. Form fields and annotations are read from what they show, and a finding in one covers the whole field. Small pictures (logos, icons) inside pages that have text are not analysed.",
    ];
    const list = (pagesList: readonly number[]): string =>
      `${pagesList.slice(0, 12).join(", ")}${pagesList.length > 12 ? "…" : ""}`;
    const unread = empty.filter((n) => !ocr.has(n - 1));
    if (unread.length > 0) {
      notices.unshift(
        `Page${unread.length > 1 ? "s" : ""} ${list(unread)} ${unread.length > 1 ? "have" : "has"} no text layer and ${options.reader ? "was not read (too many scanned pages)" : "could not be read"}, so nothing on ${unread.length > 1 ? "them" : "it"} was analysed.`,
      );
    }
    const scans = empty.filter((n) => ocr.has(n - 1));
    if (scans.length > 0) {
      notices.unshift(
        `Scanned page${scans.length > 1 ? "s" : ""} ${list(scans)} read with OCR, which can misread characters. Check the result by eye.`,
      );
    }
    const readPictures = [...pictures.keys()].filter((n) => ocr.has(n - 1));
    if (readPictures.length > 0) {
      notices.unshift(
        `Pictures on page${readPictures.length > 1 ? "s" : ""} ${list(readPictures)} were read with OCR as well, because they can hold text (a scan with a digital stamp, a photo of a document). OCR can misread characters. Check the result by eye.`,
      );
    }
    const unreadPictures = [...pictures.keys()].filter((n) => !ocr.has(n - 1));
    if (unreadPictures.length > 0) {
      notices.unshift(
        `Page${unreadPictures.length > 1 ? "s" : ""} ${list(unreadPictures)} ${unreadPictures.length > 1 ? "have" : "has"} pictures that were not read${options.reader ? " (too many pages to read)" : ""}, so nothing inside them was analysed.`,
      );
    }

    return {
      kind: "pdf",
      name,
      pdf: { bytes, runs, ocrPages },
      ...(ocrPages.length > 0 ? { ocr: true } : {}),
      text,
      notices,
      redact: (edits, values, options) =>
        redactPdf(pdfjs, rasterizer, name, bytes, runs, ocrPages, edits, {
          values,
          keepUntouched: options?.keepUntouchedPages === true,
          // Pages whose text was read (text layer or OCR). A page nobody could read, or with a
          // large picture nobody could read, is never kept.
          analysed: new Set(
            pages
              .map((_, i) => i)
              .filter((i) => ocr.has(i) || (!empty.includes(i + 1) && !pictures.has(i + 1))),
          ),
        }),
    };
  } finally {
    await doc.close();
  }
}

interface PdfRedactOptions {
  readonly values: readonly string[];
  readonly keepUntouched: boolean;
  readonly analysed: ReadonlySet<number>;
}

async function redactPdf(
  pdfjs: PdfJs,
  rasterizer: Rasterizer,
  name: string,
  bytes: Uint8Array,
  runs: ReturnType<typeof buildDocumentText>["runs"],
  ocrPages: readonly OcrPageRef[],
  edits: readonly RedactionEdit[],
  options: PdfRedactOptions,
): Promise<RedactionResult> {
  const rects = [...rectsForRanges(runs, edits), ...ocrRects(ocrPages, edits)];
  const doc = await open(pdfjs, bytes);
  const total = doc.numPages;

  // Optional hybrid export: pages that were analysed and have no finding are copied as they were.
  const notices: string[] = [];
  const keep: number[] = [];
  let copied: ReturnType<PdfSource["copyPages"]> | undefined;
  if (options.keepUntouched) {
    const covered = new Set(rects.map((r) => r.page));
    const candidates = Array.from({ length: total }, (_, i) => i).filter(
      (i) => options.analysed.has(i) && !covered.has(i),
    );
    try {
      copied = candidates.length > 0 ? new PdfSource(bytes).copyPages(candidates) : undefined;
      if (copied) keep.push(...candidates);
    } catch (e) {
      notices.push(
        `Could not keep pages unchanged (${e instanceof PdfCopyError ? e.message : "unreadable structure"}). Every page was rebuilt as an image instead.`,
      );
    }
  }
  const kept = new Set(keep);

  const images = new Map<number, ImagePage>();
  try {
    for (let n = 1; n <= total; n++) {
      if (kept.has(n - 1)) continue;
      const page = await doc.getPage(n);
      images.set(
        n - 1,
        await rasterizer.rasterize(
          page,
          rects.filter((r) => r.page === n - 1),
        ),
      );
      page.cleanup();
    }
  } finally {
    await doc.close();
  }
  const output = writePdf(
    Array.from({ length: total }, (_, i): ImagePage | KeptPage => {
      const k = keep.indexOf(i);
      const image = images.get(i);
      if (k >= 0) return { kept: k };
      if (!image) throw new Error("A rebuilt page is missing.");
      return image;
    }),
    copied,
  );
  const verification =
    keep.length === 0
      ? await verifyImageOnly(pdfjs, output)
      : await verifyHybrid(pdfjs, bytes, output, kept, options.values);
  notices.unshift(
    `Covered ${String(rects.length)} area(s) on ${String(new Set(rects.map((r) => r.page)).size)} page(s).`,
  );
  if (keep.length > 0)
    notices.push(
      `${String(keep.length)} page(s) with no findings were copied unchanged and keep their selectable text, so anything the detectors missed on them can still be copied. The other ${String(total - keep.length)} page(s) were rebuilt as images.`,
    );
  const shown = [...images.keys()].slice(0, 20);
  return {
    bytes: output,
    mime: MIME,
    filename: name.replace(/\.pdf$/i, "") + ".redacted.pdf",
    notices,
    verification,
    previews: shown.map((i) => new Uint8Array(images.get(i)?.jpeg ?? [])),
    previewPages: shown.map((i) => i + 1),
  };
}

/** The pages of `bytes` as one text per page, to compare original and copy. */
async function pageTexts(pdfjs: PdfJs, bytes: Uint8Array): Promise<string[]> {
  const doc = await open(pdfjs, bytes);
  try {
    // Page text only: copied pages leave form fields and annotations behind.
    return (await readItems(doc)).pages.map((items) =>
      items
        .filter((i) => i.whole !== true)
        .map((i) => i.str)
        .join("\n"),
    );
  } finally {
    await doc.close();
  }
}

/**
 * Checks a hybrid OUTPUT: rebuilt pages have no text layer, copied pages carry exactly the text of
 * the original page, no masked value occurs on a copied page, and there is no document metadata.
 */
export async function verifyHybrid(
  pdfjs: PdfJs,
  original: Uint8Array,
  output: Uint8Array,
  kept: ReadonlySet<number>,
  values: readonly string[],
): Promise<{ ok: boolean; message: string }> {
  const before = await pageTexts(pdfjs, original);
  const after = await pageTexts(pdfjs, output);
  if (after.length !== before.length)
    return { ok: false, message: "The output has a different number of pages. Do not share it." };
  const doc = await open(pdfjs, output);
  let info: Record<string, unknown>;
  try {
    info = (await doc.getMetadata()).info;
  } finally {
    await doc.close();
  }
  const personal = ["Title", "Author", "Subject", "Keywords", "Creator"].filter(
    (k) => typeof info[k] === "string" && info[k] !== "",
  );
  if (personal.length > 0)
    return {
      ok: false,
      message: `The output still has metadata (${personal.join(", ")}). Do not share it.`,
    };
  for (let i = 0; i < after.length; i++) {
    const text = after[i] ?? "";
    if (!kept.has(i)) {
      if (text.trim() !== "")
        return {
          ok: false,
          message: `Rebuilt page ${String(i + 1)} still has text. Do not share it.`,
        };
    } else {
      if (text !== (before[i] ?? ""))
        return {
          ok: false,
          message: `Copied page ${String(i + 1)} differs from the original. Do not share it.`,
        };
      const leaked = values.find((v) => containsWord(text, v));
      if (leaked !== undefined)
        return {
          ok: false,
          message: `A masked value still appears on copied page ${String(i + 1)}, where nothing was detected. Export as page images instead.`,
        };
    }
  }
  return {
    ok: true,
    message: `Verified: ${String(kept.size)} page(s) are unchanged copies and the rest have no text layer. No masked value appears on a copied page, and there is no document metadata.`,
  };
}
