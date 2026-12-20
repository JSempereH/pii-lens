// @vitest-environment node
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { PdfCopyError, PdfSource } from "./copy";
import { buildCompressedPdf, buildTextPdf } from "./fixture";
import { extractRuns, type PdfJs } from "./index";
import { writePdf } from "./writer";

const lib = pdfjs as unknown as PdfJs;
const PAGES = [["Alpha page one"], ["Beta page two", "second line"], ["Gamma page three"]];

describe.each([
  ["classic cross-reference table", () => buildTextPdf(PAGES)],
  ["compressed object and cross-reference streams", () => buildCompressedPdf(PAGES)],
])("copying pages from a PDF with a %s", (_name, make) => {
  it("counts the pages", () => {
    expect(new PdfSource(make()).pageCount).toBe(3);
  });

  it("copies chosen pages unchanged, in the order given, into a PDF pdf.js can read", async () => {
    const src = new PdfSource(make());
    const copied = src.copyPages([2, 0]);
    const out = writePdf([{ kept: 0 }, { kept: 1 }], copied);
    const { text } = await extractRuns(lib, out);
    expect(text).toContain("Gamma page three");
    expect(text).toContain("Alpha page one");
    expect(text).not.toContain("Beta");
    expect(text.indexOf("Gamma")).toBeLessThan(text.indexOf("Alpha"));
  });

  it("writes shared objects once, however many pages use them", () => {
    const copied = new PdfSource(make()).copyPages([0, 1, 2]);
    // One font shared by all three pages, plus one content stream per page.
    expect(copied.objects).toHaveLength(4);
  });

  it("carries no document information, only the pages", async () => {
    const out = writePdf([{ kept: 0 }], new PdfSource(make()).copyPages([1]));
    const task = lib.getDocument({ data: out.slice() });
    const doc = await task.promise;
    const meta = (await doc.getMetadata()).info;
    expect(meta.Title ?? "").toBe("");
    expect(meta.Author ?? "").toBe("");
    await task.destroy();
  });
});

describe("what is refused", () => {
  it("does not copy from an encrypted file", () => {
    const pdf = new TextDecoder("latin1")
      .decode(buildTextPdf([["x"]]))
      .replace("/Root 1 0 R", "/Root 1 0 R /Encrypt 3 0 R");
    const src = new PdfSource(Uint8Array.from(pdf, (c) => c.charCodeAt(0)));
    expect(src.encrypted).toBe(true);
    expect(() => src.copyPages([0])).toThrow(PdfCopyError);
  });

  it("fails clearly on bytes that are not a PDF", () => {
    expect(() => new PdfSource(new TextEncoder().encode("hello"))).toThrow(PdfCopyError);
  });

  it("fails clearly on a page that does not exist", () => {
    expect(() => new PdfSource(buildTextPdf([["x"]])).copyPages([5])).toThrow(PdfCopyError);
  });
});
