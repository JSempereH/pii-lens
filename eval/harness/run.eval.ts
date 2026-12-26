import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { env } from "@huggingface/transformers";
import { expect, it } from "vitest";
import { mergeSpans } from "../../src/core/merge";
import {
  predictWords,
  detectEntities,
  type EngineOptions,
  type NerBackend,
} from "../../src/core/ner/engine";
import { loadTransformersBackend } from "../../src/core/ner/transformers-backend";
import { addRepeats } from "../../src/core/repeats";
import { RulesDetector } from "../../src/core/rules";
import type { Span } from "../../src/core/types";

/**
 * Evaluation harness. Reads a JSONL dataset, runs the REAL detectors and writes
 * one JSON line per document. All settings come from environment variables:
 *   EVAL_INPUT   dataset .jsonl (fields: id, text)
 * In the output, `merged` is what the app shows and `layers` is the same before repeated mentions
 * are added (src/core/repeats.ts), so the effect of that step can be measured.
 *   EVAL_OUTPUT  predictions .jsonl
 *   EVAL_DTYPE   q8 | fp16 | fp32 | none (none = rules only)
 *   EVAL_MAXSEQ / EVAL_OVERLAP  optional window size and overlap in tokens (default 512 and 64)
 *   EVAL_CACHE   model cache directory
 *   EVAL_WORDS   1 to also write per-word P(entity) (for calibration)
 *   EVAL_RECASE  off to disable Title Case recasing of lowercase/uppercase text (default: auto)
 *   EVAL_LIMIT   optional max documents
 *   EVAL_THRESHOLD optional model decision threshold (number)
 *   EVAL_THRESHOLDS optional JSON object of thresholds per model label
 */
const input = process.env.EVAL_INPUT;
const output = process.env.EVAL_OUTPUT;
const dtype = process.env.EVAL_DTYPE ?? "none";
const recase =
  process.env.EVAL_RECASE === "off"
    ? "off"
    : process.env.EVAL_RECASE === "aggressive"
      ? "aggressive"
      : "auto";

const slim = (s: Span) => ({
  s: s.start,
  e: s.end,
  t: s.type,
  d: s.detector,
  p: s.score,
  r: s.ruleId ?? null,
});

it.skipIf(!input || !output)("evaluates", async () => {
  const docs = readFileSync(input ?? "", "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as { id: string; text: string });
  const limit = Number(process.env.EVAL_LIMIT ?? docs.length);
  const rules = new RulesDetector();

  let backend: NerBackend | null = null;
  let loadMs = 0;
  if (dtype !== "none") {
    if (process.env.EVAL_CACHE) env.cacheDir = process.env.EVAL_CACHE;
    const t0 = performance.now();
    backend = await loadTransformersBackend({
      device: "cpu",
      dtype: dtype as "q8" | "fp16" | "fp32",
    });
    loadMs = performance.now() - t0;
    if (process.env.EVAL_MAXSEQ)
      backend = { ...backend, maxSequence: Number(process.env.EVAL_MAXSEQ) };
  }
  // EVAL_THRESHOLD: one number. EVAL_THRESHOLDS: JSON object per label, for example {"PER":0.2}.
  const threshold: number | Record<string, number> | undefined = process.env.EVAL_THRESHOLDS
    ? (JSON.parse(process.env.EVAL_THRESHOLDS) as Record<string, number>)
    : process.env.EVAL_THRESHOLD
      ? Number(process.env.EVAL_THRESHOLD)
      : undefined;
  writeFileSync(output ?? "", "");

  for (const doc of docs.slice(0, limit)) {
    const t0 = performance.now();
    const ruleSpans = [...(await rules.detect(doc.text))];
    const t1 = performance.now();
    let modelSpans: Span[] = [];
    let words: unknown[] | undefined;
    if (backend) {
      const options: EngineOptions = {
        recase,
        ...(threshold === undefined ? {} : { threshold }),
        ...(process.env.EVAL_OVERLAP ? { overlap: Number(process.env.EVAL_OVERLAP) } : {}),
      };
      modelSpans = await detectEntities(doc.text, backend, options);
      if (process.env.EVAL_WORDS === "1") {
        const scored = await predictWords(doc.text, backend, { recase });
        words = scored.map((w) => {
          // best entity label by summed B-/I- mass
          let best = "";
          let mass = -1;
          const byType = new Map<string, number>();
          backend.labels.forEach((l, i) => {
            if (l === "O") return;
            const k = l.slice(2);
            byType.set(k, (byType.get(k) ?? 0) + (w.probs[i] ?? 0));
          });
          for (const [k, v] of byType) if (v > mass) [best, mass] = [k, v];
          // Full precision on purpose: calibration compares scores with thresholds exactly.
          return [w.start, w.end, w.pEntity, best];
        });
      }
    }
    const t2 = performance.now();
    // What the app shows: the merged layers plus the other mentions of each value.
    const layers = mergeSpans([...ruleSpans, ...modelSpans]);
    const merged = addRepeats(doc.text, layers);
    appendFileSync(
      output ?? "",
      JSON.stringify({
        id: doc.id,
        rules: ruleSpans.map(slim),
        model: modelSpans.map(slim),
        layers: layers.map(slim),
        merged: merged.map(slim),
        ms: { rules: t1 - t0, model: backend ? t2 - t1 : 0 },
        ...(words ? { words } : {}),
      }) + "\n",
    );
  }
  appendFileSync(
    output ?? "",
    JSON.stringify({ meta: { dtype, loadMs, docs: Math.min(limit, docs.length) } }) + "\n",
  );
  expect(true).toBe(true);
});
