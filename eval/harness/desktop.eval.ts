import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { mergeSpans } from "../../src/core/merge";
import {
  EXTENDED_LABELS,
  EXTENDED_THRESHOLD,
  ExtendedDetector,
  type ExtendedEntity,
} from "../../src/core/ner/extended";
import { addRepeats } from "../../src/core/repeats";
import { RulesDetector } from "../../src/core/rules";
import type { EntityType, Span } from "../../src/core/types";

/**
 * The desktop app's text analysis, end to end, with the app's own code: the rules, the DistilBERT
 * layer and the extended detector, joined by mergeSpans as useDetection does (balanced profile), plus
 * the repeated mentions Workspace adds (`layers` in the output is the result without them).
 *   EVAL_INPUT     dataset .jsonl (id, text)
 *   EVAL_BASE      run.eval.ts output for the same documents (q8): its DistilBERT spans are reused,
 *                  because the model is the slow part and the balanced profile is run.eval.ts's default
 *   EVAL_EXTENDED  the Rust engine's entities, from desktop/gliner/examples/run_jsonl.rs
 *   EVAL_OUTPUT    one line per document: {id, merged}, in run.eval.ts's span format
 * The rules are run again with the current code, and the web app's merged spans are rebuilt from
 * them and checked against EVAL_BASE, so a stale baseline fails instead of being scored.
 */
const input = process.env.EVAL_INPUT;
const base = process.env.EVAL_BASE;
const extended = process.env.EVAL_EXTENDED;
const output = process.env.EVAL_OUTPUT;

interface Slim {
  s: number;
  e: number;
  t: EntityType;
  d: Span["detector"];
  p: number;
  r: string | null;
}
const slim = (s: Span): Slim => ({
  s: s.start,
  e: s.end,
  t: s.type,
  d: s.detector,
  p: s.score,
  r: s.ruleId ?? null,
});
const span = (s: Slim): Span => ({
  start: s.s,
  end: s.e,
  type: s.t,
  detector: s.d,
  score: s.p,
  status: "pending",
  ...(s.r ? { ruleId: s.r } : {}),
});
const lines = (path: string) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);

it.skipIf(!input || !base || !extended || !output)("runs the desktop pipeline", async () => {
  const texts = new Map(lines(input ?? "").map((d) => [d.id as string, d.text as string]));
  const baseline = new Map(
    lines(base ?? "")
      .filter((r) => "id" in r)
      .map((r) => [r.id as string, r as { model: Slim[]; merged: Slim[] }]),
  );
  const rules = new RulesDetector();
  const out: string[] = [];
  let stale = 0;

  for (const row of lines(extended ?? "")) {
    const id = row.id as string;
    const text = texts.get(id);
    const b = baseline.get(id);
    if (text === undefined || b === undefined) throw new Error(`no text or baseline for ${id}`);
    const ruleSpans = await rules.detect(text);
    const distilbert = b.model.map(span);
    const web = addRepeats(text, mergeSpans([...ruleSpans, ...distilbert])).map(slim);
    if (JSON.stringify(web) !== JSON.stringify(b.merged)) stale++;

    // The extended detector as the app builds it, with the native call replaced by the engine's
    // recorded answer. It checks that the app asks for the labels and threshold that were run.
    const detector = new ExtendedDetector((t, labels, threshold) => {
      expect(t).toBe(text);
      expect(labels).toEqual(Object.keys(EXTENDED_LABELS));
      expect(threshold).toBe(EXTENDED_THRESHOLD);
      return Promise.resolve(row.spans as ExtendedEntity[]);
    });
    const ext = await detector.detect(text);
    const layers = mergeSpans([...ruleSpans, ...distilbert, ...ext]);
    const merged = addRepeats(text, layers);
    out.push(JSON.stringify({ id, layers: layers.map(slim), merged: merged.map(slim) }));
  }
  writeFileSync(output ?? "", out.join("\n") + "\n");
  expect(stale, "documents whose baseline no longer matches the current rules and merge").toBe(0);
});
