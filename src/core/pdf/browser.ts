import type { LoadedDocument } from "../documents";
import { ocrWorkers } from "../ocr/concurrency";
import { toCanvasRect, type Rect } from "./geometry";
import {
  loadPdfWith,
  type LoadOptions,
  type PageReader,
  type PdfDocument,
  type PdfJs,
  type PdfPage,
  type Rasterizer,
} from "./index";
import type { ImagePage } from "./writer";

/**
 * Browser wiring: loads pdf.js lazily (so the main bundle stays small), points
 * it at the worker we ship (same origin, as the CSP requires) and rasterizes
 * pages with a canvas.
 */
const rasterizer: Rasterizer = {
  async rasterize(page: PdfPage, rects: readonly Rect[]): Promise<ImagePage> {
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available in this browser.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    ctx.fillStyle = "#000000";
    for (const r of rects) {
      const box = toCanvasRect(r, viewport.transform);
      ctx.fillRect(
        Math.floor(box.x),
        Math.floor(box.y),
        Math.ceil(box.w) + 1,
        Math.ceil(box.h) + 1,
      );
    }
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", 0.88);
    });
    if (!blob) throw new Error("Could not encode the page image.");
    const jpeg = new Uint8Array(await blob.arrayBuffer());
    const pts = page.getViewport({ scale: 1 });
    canvas.width = 0; // release the bitmap memory right away
    return {
      width: pts.width,
      height: pts.height,
      jpeg,
      pixelWidth: Math.ceil(viewport.width),
      pixelHeight: Math.ceil(viewport.height),
    };
  },
};

/** Scanned pages: render at about 300 DPI (the sweet spot measured in eval/ocr) and read them. */
const OCR_SCALE = 300 / 72;

/** A copy of one area of a canvas, and where it was. */
function cropCanvas(
  source: HTMLCanvasElement,
  box: { x: number; y: number; w: number; h: number },
): { canvas: HTMLCanvasElement; x: number; y: number } {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.min(source.width, Math.ceil(box.x + box.w)) - x);
  canvas.height = Math.max(1, Math.min(source.height, Math.ceil(box.y + box.h)) - y);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser.");
  ctx.drawImage(source, x, y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return { canvas, x, y };
}

const pageReader: PageReader = {
  async read(page, signal, area) {
    const { getOcrEngine, MAX_OCR_SIDE, OCR_LANGUAGES } = await import("../ocr/browser");
    const points = page.getViewport({ scale: 1 });
    const scale = Math.min(OCR_SCALE, MAX_OCR_SIDE / Math.max(points.width, points.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available in this browser.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    const crop = area ? cropCanvas(canvas, toCanvasRect(area, viewport.transform)) : null;
    try {
      const result = await getOcrEngine().recognize(
        crop?.canvas ?? canvas,
        OCR_LANGUAGES,
        signal ? { signal } : undefined,
      );
      if (!crop) return { page: result, scale };
      const { x, y } = crop;
      return {
        page: {
          width: canvas.width,
          height: canvas.height,
          words: result.words.map((w) => ({
            ...w,
            box: [w.box[0] + x, w.box[1] + y, w.box[2] + x, w.box[3] + y] as const,
          })),
        },
        scale,
      };
    } finally {
      canvas.width = 0; // release the bitmap memory right away
      if (crop) crop.canvas.width = 0;
    }
  },
};

let pdfjsPromise: Promise<PdfJs> | undefined;

async function getPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= (async () => {
    const [lib, worker] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    lib.GlobalWorkerOptions.workerSrc = new URL(worker.default, window.location.href).href;
    return lib as unknown as PdfJs;
  })();
  return pdfjsPromise;
}

/** A document kept open for the review view. `close` releases it. */
export async function openPdfForViewing(
  bytes: Uint8Array,
): Promise<{ doc: PdfDocument; close: () => Promise<void> }> {
  const task = (await getPdfJs()).getDocument({
    data: bytes.slice(),
    isEvalSupported: false,
    useSystemFonts: true,
  });
  return { doc: await task.promise, close: () => task.destroy() };
}

export async function loadPdf(
  name: string,
  bytes: Uint8Array,
  options: Omit<LoadOptions, "reader"> = {},
): Promise<LoadedDocument> {
  return loadPdfWith(await getPdfJs(), rasterizer, name, bytes, {
    ...options,
    reader: pageReader,
    concurrency: ocrWorkers(),
  });
}
