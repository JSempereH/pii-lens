import { readFileSync, writeFileSync } from "node:fs";
import { env } from "@huggingface/transformers";
import { it } from "vitest";
import { mergeSpans } from "../../src/core/merge";
import { detectEntities, type NerBackend } from "../../src/core/ner/engine";
import { loadTransformersBackend } from "../../src/core/ner/transformers-backend";
import { OcrRulesDetector } from "../../src/core/ocr/tolerant";
import { RulesDetector } from "../../src/core/rules";

/**
 * Runs the app's detectors on text that OCR produced. OCR_IN is the output of
 * eval/ocr/ocr_run.mjs, OCR_OUT receives the spans (offsets into the OCR text).
 * OCR_TOLERANT=0 uses the plain rules. OCR_MODEL=1 also runs the language model, OCR_RECASE=aggressive|auto|off sets recasing.
 */
const input = process.env.OCR_IN;
const output = process.env.OCR_OUT;

it.skipIf(!input || !output)("detects on OCR text", async () => {
  const ocr = JSON.parse(readFileSync(input ?? "", "utf8")) as {
    pages: Record<string, { text: string }>;
  };
  // OCR_TOLERANT=0 runs the plain rules, to measure what the OCR repairs add.
  const rules = process.env.OCR_TOLERANT === "0" ? new RulesDetector() : new OcrRulesDetector();
  let backend: NerBackend | null = null;
  if (process.env.OCR_MODEL === "1") {
    if (process.env.EVAL_CACHE) env.cacheDir = process.env.EVAL_CACHE;
    backend = await loadTransformersBackend({ device: "cpu", dtype: "q8" });
  }
  const recase =
    process.env.OCR_RECASE === "aggressive"
      ? "aggressive"
      : process.env.OCR_RECASE === "off"
        ? "off"
        : "auto";
  const result: Record<string, { s: number; e: number; t: string; d: string }[]> = {};
  for (const [image, page] of Object.entries(ocr.pages)) {
    const spans = [...(await rules.detect(page.text))];
    if (backend) spans.push(...(await detectEntities(page.text, backend, { recase })));
    result[image] = mergeSpans(spans).map((s) => ({
      s: s.start,
      e: s.end,
      t: s.type,
      d: s.detector,
    }));
  }
  writeFileSync(output ?? "", JSON.stringify(result));
});
