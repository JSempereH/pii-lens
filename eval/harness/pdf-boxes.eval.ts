import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { it } from "vitest";
import { rectsForRanges } from "../../src/core/pdf/geometry";
import { extractRuns, type PdfJs } from "../../src/core/pdf";

/**
 * Where does the production box code put its rectangles? Reads every `*.pdf` in
 * PDFBOX_DIR with its `*.truth.json` (written by eval/pdf-boxes/make_pdfs.py), finds
 * each entity string in the extracted text and writes the rectangles the redaction
 * code would draw. eval/pdf-boxes/score.py compares them with MuPDF's glyph boxes.
 */
const dir = process.env.PDFBOX_DIR;
const out = process.env.PDFBOX_OUT;

it.skipIf(!dir || !out)("computes boxes", async () => {
  const lib = pdfjs as unknown as PdfJs;
  const result: Record<string, { text: string; start: number; rects: unknown[] }[]> = {};
  for (const file of readdirSync(dir ?? "").filter((f) => f.endsWith(".pdf"))) {
    const bytes = new Uint8Array(readFileSync(join(dir ?? "", file)));
    const truth = JSON.parse(
      readFileSync(join(dir ?? "", file.replace(/\.pdf$/, ".truth.json")), "utf8"),
    ) as { entities: { text: string }[] };
    const { text, runs } = await extractRuns(lib, bytes);
    const rows: { text: string; start: number; rects: unknown[] }[] = [];
    for (const s of new Set(truth.entities.map((e) => e.text))) {
      for (let at = text.indexOf(s); at >= 0; at = text.indexOf(s, at + 1)) {
        rows.push({
          text: s,
          start: at,
          rects: rectsForRanges(runs, [{ start: at, end: at + s.length }]),
        });
      }
    }
    result[file] = rows;
  }
  writeFileSync(out ?? "", JSON.stringify(result));
});
