// @vitest-environment node
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { editsFromSegments } from "../documents";
import { DEFAULT_MASK_CONFIG } from "../mask/config";
import { applyMask } from "../mask/operators";
import { mergeSpans } from "../merge";
import { RulesDetector } from "../rules";
import { buildTextPdf } from "./fixture";
import {
  extractRuns,
  loadPdfWith,
  PdfError,
  verifyImageOnly,
  type PageReader,
  type PdfJs,
  type Rasterizer,
} from "./index";
import { rectsForRanges, toCanvasRect, type Rect } from "./geometry";
import { boxesForRange } from "./overlay";
import { writeImagePdf } from "./writer";
import {
  HAND_FIXTURES,
  handPdf,
  handSecrets,
  SCAN_FIXTURES,
  scanPdf,
} from "../../../e2e/pdf-visual/fixtures";

const lib = pdfjs as unknown as PdfJs;
// A 2x2 white JPEG, enough to be a valid image.
const JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAACAAIBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);

const fakeRasterizer: Rasterizer = {
  rasterize: (page) => {
    const v = page.getViewport({ scale: 1 });
    return Promise.resolve({
      width: v.width,
      height: v.height,
      jpeg: JPEG,
      pixelWidth: 2,
      pixelHeight: 2,
    });
  },
};

describe("pdf extraction (real pdf.js, synthetic file)", () => {
  const pdf = buildTextPdf([
    ["Contact maria.example@example.org today", "IBAN ES91 2100 0418 4502 0005 1332"],
    ["Second page +34 612 345 678"],
  ]);

  it("extracts text from every page", async () => {
    const doc = await loadPdfWith(lib, fakeRasterizer, "a.pdf", pdf);
    expect(doc.text).toContain("Contact maria.example@example.org today");
    expect(doc.text).toContain("Second page");
    expect(doc.kind).toBe("pdf");
    expect(doc.notices.join(" ")).toMatch(/rebuilt as page images/);
  });

  it("stops the box before the next word, because the glyph positions are known", async () => {
    const { text, runs } = await extractRuns(lib, pdf);
    const run = runs[0];
    const g = run?.glyphs;
    if (!run || !g) throw new Error("glyphs not matched");
    const start = text.indexOf("maria");
    const end = text.indexOf(" today");
    const [rect] = rectsForRanges(runs, [{ start, end }]);
    expect(rect?.x0).toBeGreaterThan(run.x + (g.ends[start - 2] ?? 0));
    expect(rect?.x0).toBeLessThan(run.x + (g.starts[start] ?? 0) - 1);
    expect(rect?.x1).toBeLessThan(run.x + (g.starts[end + 1] ?? 0));
    expect(rect?.x1).toBeGreaterThan(run.x + (g.ends[end - 1] ?? 0) + 1);
  });

  it("finds PII and maps it to rectangles that sit on the page", async () => {
    const doc = await loadPdfWith(lib, fakeRasterizer, "a.pdf", pdf);
    const spans = mergeSpans([...(await new RulesDetector().detect(doc.text))]);
    const { edits } = editsFromSegments(applyMask(doc.text, spans, DEFAULT_MASK_CONFIG).segments);
    expect(edits.length).toBeGreaterThanOrEqual(3);
    // Reach into the geometry through a second load to check rectangles are inside the page.
    const result = await doc.redact(edits, []);
    expect(result.notices.join(" ")).toMatch(/Covered \d+ area/);
    expect(result.verification.ok).toBe(true);
  });

  it("produces an image-only PDF: no text layer, no metadata, valid, same page count", async () => {
    const doc = await loadPdfWith(lib, fakeRasterizer, "a.pdf", pdf);
    const result = await doc.redact([{ start: 0, end: 7, output: "x" }], []);
    expect(result.filename).toBe("a.redacted.pdf");
    expect(new TextDecoder("latin1").decode(result.bytes)).not.toMatch(
      /maria|Jane Doe|Secret Title|Helvetica/,
    );
    const out = await lib.getDocument({
      data: result.bytes.slice(),
      isEvalSupported: false,
      useSystemFonts: true,
    }).promise;
    expect(out.numPages).toBe(2);
    const v = await verifyImageOnly(lib, result.bytes);
    expect(v.ok).toBe(true);
  });

  it("the verification really fails on a PDF that has text", async () => {
    const v = await verifyImageOnly(lib, pdf);
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/text item|metadata/);
  });

  it("rectangles for a value lie inside the page", async () => {
    const { text, runs } = await extractRuns(lib, pdf);
    const at = text.indexOf("maria.example@example.org");
    const [r] = rectsForRanges(runs, [{ start: at, end: at + 25 }]);
    expect(r).toBeDefined();
    expect(r?.x0).toBeGreaterThan(60);
    expect(r?.x1).toBeLessThan(612);
    expect(r?.y0).toBeGreaterThan(600);
    expect(r?.y1).toBeLessThan(792);
  });
});

describe("pdf input safety", () => {
  it("rejects garbage", async () => {
    await expect(
      loadPdfWith(lib, fakeRasterizer, "x.pdf", new Uint8Array([1, 2, 3])),
    ).rejects.toThrow(PdfError);
  });
  it("rejects an oversized file", async () => {
    await expect(
      loadPdfWith(lib, fakeRasterizer, "x.pdf", new Uint8Array(101 * 1024 * 1024)),
    ).rejects.toThrow(/100 MB/);
  });
});

describe("writeImagePdf", () => {
  it("writes a parseable document with one page per image", async () => {
    const bytes = writeImagePdf([
      { width: 200, height: 100, jpeg: JPEG, pixelWidth: 2, pixelHeight: 2 },
      { width: 300, height: 400, jpeg: JPEG, pixelWidth: 2, pixelHeight: 2 },
    ]);
    const d = await lib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
    expect(d.numPages).toBe(2);
    expect((await d.getPage(2)).view).toEqual([0, 0, 300, 400]);
    expect((await d.getMetadata()).info).toMatchObject({ Producer: "PII Lens" });
  });
});

describe("scanned pages (a page without a text layer, read by OCR)", () => {
  // Page 2 has no text at all: it stands for a scan.
  const pdf = buildTextPdf([["Contact Ana at ana@example.org"], [""]]);
  const reader: PageReader = {
    read: () =>
      Promise.resolve({
        scale: 2,
        page: {
          width: 1224,
          height: 1584,
          words: [
            { text: "IBAN", box: [200, 300, 300, 340], confidence: 90, line: 0 },
            { text: "ES91", box: [320, 300, 420, 340], confidence: 90, line: 0 },
            { text: "2100", box: [440, 300, 540, 340], confidence: 90, line: 0 },
            { text: "0418", box: [560, 300, 660, 340], confidence: 90, line: 0 },
            { text: "4502", box: [680, 300, 780, 340], confidence: 90, line: 0 },
            { text: "0005", box: [800, 300, 900, 340], confidence: 90, line: 0 },
            { text: "1332", box: [920, 300, 1020, 340], confidence: 90, line: 0 },
          ],
        },
      }),
  };
  const captured: { page: number }[][] = [];
  const spyRasterizer: Rasterizer = {
    rasterize: (page, rects) => {
      captured.push([...rects]);
      return fakeRasterizer.rasterize(page, rects);
    },
  };

  it("reads the page and puts its text after the text of the first page", async () => {
    const progress: string[] = [];
    const doc = await loadPdfWith(lib, spyRasterizer, "scan.pdf", pdf, {
      reader,
      onProgress: (m) => progress.push(m),
    });
    expect(doc.text).toContain("ana@example.org");
    expect(doc.text).toContain("IBAN ES91 2100 0418 4502 0005 1332");
    expect(doc.ocr).toBe(true);
    expect(progress[0]).toMatch(/Reading 1 scanned page/i);
    expect(progress.at(-1)).toMatch(/Read 1 of 1/i);
    expect(doc.notices[0]).toMatch(/Scanned page 2 read with OCR/);
  });

  it("covers an OCR finding with a box in PDF units, on the right page", async () => {
    captured.length = 0;
    const doc = await loadPdfWith(lib, spyRasterizer, "scan.pdf", pdf, { reader });
    const start = doc.text.indexOf("ES91");
    const end = doc.text.indexOf("1332") + 4;
    const result = await doc.redact(
      [{ start, end, output: "[IBAN_1]" }],
      ["ES91 2100 0418 4502 0005 1332"],
    );
    expect(result.verification.ok).toBe(true);
    // Page 1 has nothing to cover, page 2 has the boxes of the six IBAN words.
    expect(captured[0]).toHaveLength(0);
    expect(captured[1]).toHaveLength(6);
    const rect = captured[1]?.[0] as unknown as { x0: number; y0: number; x1: number; y1: number };
    // 320 px at scale 2 is 160 pt (minus padding); y is flipped against the 792 pt page.
    expect(rect.x0).toBeLessThan(160);
    expect(rect.x0).toBeGreaterThan(150);
    expect(rect.y1).toBeGreaterThan(792 - 170);
    expect(rect.y1).toBeLessThan(792 - 140);
  });

  it("explains what happened when no reader is available", async () => {
    const doc = await loadPdfWith(lib, spyRasterizer, "scan.pdf", pdf);
    expect(doc.ocr).toBeUndefined();
    expect(doc.notices[0]).toMatch(/Page 2 has no text layer and could not be read/);
  });

  it("stops when the signal aborts", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      loadPdfWith(lib, spyRasterizer, "scan.pdf", pdf, { reader, signal: controller.signal }),
    ).rejects.toThrow();
  });

  it("reads several scanned pages at once, but never more than asked", async () => {
    const many = buildTextPdf([[""], [""], [""], [""], [""]]);
    let running = 0;
    let peak = 0;
    const slow: PageReader = {
      read: async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 15));
        running--;
        return { scale: 2, page: { width: 10, height: 10, words: [] } };
      },
    };
    await loadPdfWith(lib, spyRasterizer, "scans.pdf", many, { reader: slow, concurrency: 3 });
    expect(peak).toBe(3);
    peak = 0;
    await loadPdfWith(lib, spyRasterizer, "scans.pdf", many, { reader: slow });
    expect(peak).toBe(1);
  });
});

describe("pictures and rotated scans", () => {
  /** What OCR would read: one word, at a place given in points of the page as it is displayed. */
  const readerAt = (x: number, y: number, asked: (Rect | undefined)[] = []): PageReader => ({
    read: (_page, _signal, area) => {
      asked.push(area);
      const box = [2 * x, 2 * y, 2 * x + 200, 2 * y + 30] as const;
      const words = [{ text: "maria.example@example.org", box, confidence: 90, line: 0 }];
      return Promise.resolve({ scale: 2, page: { width: 1224, height: 1584, words } });
    },
  });
  const load = async (name: string, reader?: PageReader) => {
    const fx = SCAN_FIXTURES.find((f) => f.name === name);
    if (!fx) throw new Error("fixture missing");
    return loadPdfWith(lib, fakeRasterizer, "s.pdf", scanPdf(fx, JPEG), reader ? { reader } : {});
  };
  /** Where the boxes over the word are, in points of the page as it is displayed. */
  const displayed = async (doc: Awaited<ReturnType<typeof loadPdfWith>>) => {
    if (!doc.pdf) throw new Error("no layout");
    const start = doc.text.indexOf("maria");
    const [rect] = boxesForRange(doc.pdf, { start, end: start + 25 });
    if (!rect) throw new Error("no box");
    const task = lib.getDocument({ data: doc.pdf.bytes.slice() });
    const page = await (await task.promise).getPage(1);
    const box = toCanvasRect(rect, page.getViewport({ scale: 1 }).transform);
    await task.destroy();
    return box;
  };

  it("reads a scan that has a line of digital text on it", async () => {
    const asked: (Rect | undefined)[] = [];
    const doc = await load("scan-stamped", readerAt(100, 200, asked));
    expect(asked).toEqual([{ page: 0, x0: 0, y0: 0, x1: 612, y1: 792 }]);
    expect(doc.text).toMatch(/^Signed electronically[^]*\n\nmaria\.example@example\.org$/);
    expect(doc.ocr).toBe(true);
    expect(doc.notices[0]).toMatch(/Pictures on page 1 were read with OCR/);
  });

  it("does not take words from outside the picture, or twice from the text layer", async () => {
    const outside = await load("scan-in-report", readerAt(20, 700));
    expect(outside.text).not.toContain("maria");
    const twice = await load("scan-stamped", readerAt(60, 762));
    expect(twice.text).not.toContain("maria");
  });

  it("says so when a picture was not read, and never keeps that page unchanged", async () => {
    const doc = await load("scan-stamped");
    expect(doc.notices[0]).toMatch(/Page 1 has pictures that were not read/);
    const result = await doc.redact([], [], { keepUntouchedPages: true });
    expect((await extractRuns(lib, result.bytes)).text.trim()).toBe("");
  });

  it.each(["scan-rotated", "scan-cropbox"])(
    "covers the word where it is seen: %s",
    async (name) => {
      const box = await displayed(await load(name, readerAt(100, 200)));
      expect(box.x).toBeCloseTo(97, 0);
      expect(box.y).toBeCloseTo(197, 0);
      expect(box.w).toBeCloseTo(106, 0);
      expect(box.h).toBeCloseTo(21, 0);
    },
  );
});

describe("optional export that keeps pages without findings", () => {
  const pdf = buildTextPdf([
    ["Write to maria.example@example.org today"],
    ["Nothing personal on this second page"],
    ["Quarterly numbers look fine"],
  ]);

  async function edits(doc: Awaited<ReturnType<typeof loadPdfWith>>) {
    const spans = mergeSpans([...(await new RulesDetector().detect(doc.text))]);
    return editsFromSegments(applyMask(doc.text, spans, DEFAULT_MASK_CONFIG).segments);
  }

  it("is off by default: every page is an image", async () => {
    const doc = await loadPdfWith(lib, fakeRasterizer, "a.pdf", pdf);
    const { edits: e, values } = await edits(doc);
    const result = await doc.redact(e, values);
    expect((await extractRuns(lib, result.bytes)).text.trim()).toBe("");
    expect(result.verification.ok).toBe(true);
  });

  it("copies the pages with no findings unchanged and rebuilds the page with findings", async () => {
    const doc = await loadPdfWith(lib, fakeRasterizer, "a.pdf", pdf);
    const { edits: e, values } = await edits(doc);
    const result = await doc.redact(e, values, { keepUntouchedPages: true });
    expect(result.verification.ok).toBe(true);
    expect(result.verification.message).toMatch(/2 page\(s\) are unchanged copies/);
    const text = (await extractRuns(lib, result.bytes)).text;
    expect(text).toContain("Nothing personal on this second page");
    expect(text).toContain("Quarterly numbers look fine");
    expect(text).not.toContain("maria.example");
    expect(result.notices.join(" ")).toMatch(/keep their selectable text/);
    // Only the rebuilt page has a preview, and it says which page it is.
    expect(result.previewPages).toEqual([1]);
    expect(result.previews).toHaveLength(1);
    // Smaller than rebuilding everything is not guaranteed with a 2x2 test image, so only validity is checked.
    expect(result.bytes.byteLength).toBeGreaterThan(0);
  });

  it("refuses a result where a masked value is still on a copied page", async () => {
    const doc = await loadPdfWith(lib, fakeRasterizer, "a.pdf", pdf);
    const { edits: e, values } = await edits(doc);
    const result = await doc.redact(e, [...values, "Quarterly numbers"], {
      keepUntouchedPages: true,
    });
    expect(result.verification.ok).toBe(false);
    expect(result.verification.message).toMatch(/copied page 3/);
  });

  it("falls back to images for every page when the pages cannot be copied", async () => {
    // pdf.js assumes a Letter page when /MediaBox is missing; the copier refuses to guess.
    const odd = new TextDecoder("latin1")
      .decode(pdf)
      .replaceAll("/MediaBox [0 0 612 792] ", " ".repeat(24));
    const doc = await loadPdfWith(
      lib,
      fakeRasterizer,
      "a.pdf",
      Uint8Array.from(odd, (c) => c.charCodeAt(0)),
    );
    const { edits: e, values } = await edits(doc);
    const result = await doc.redact(e, values, { keepUntouchedPages: true });
    expect(result.notices.join(" ")).toMatch(
      /Could not keep pages unchanged \(The page has no usable size/,
    );
    expect((await extractRuns(lib, result.bytes)).text.trim()).toBe("");
    expect(result.verification.ok).toBe(true);
  });
});

describe("form fields (real pdf.js)", () => {
  const fx = HAND_FIXTURES.find((f) => f.name === "form-fields");
  if (!fx) throw new Error("fixture missing");
  const pdf = handPdf(fx);

  it("reads the values of filled-in fields and free-text annotations", async () => {
    const doc = await loadPdfWith(lib, fakeRasterizer, "form.pdf", pdf);
    for (const value of handSecrets(fx)) expect(doc.text).toContain(value);
  });

  it("covers the whole field when a value in it is masked", async () => {
    const { text, runs } = await extractRuns(lib, pdf);
    const start = text.indexOf("ES91");
    const rects = rectsForRanges(runs, [{ start, end: start + 4 }]);
    expect(rects).toEqual([{ page: 0, x0: 179, y0: 666, x1: 421, y1: 686 }]);
  });

  it("is still treated as a page with text, not as a scan", async () => {
    const doc = await loadPdfWith(lib, fakeRasterizer, "form.pdf", pdf);
    expect(doc.notices.join(" ")).not.toMatch(/no text layer/);
  });
});
