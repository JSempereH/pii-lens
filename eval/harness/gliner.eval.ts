import { readFileSync, writeFileSync } from "node:fs";
import { env } from "@huggingface/transformers";
import { it } from "vitest";
import {
  EXTENDED_LABELS,
  EXTENDED_THRESHOLD,
  type ExtendedEntity,
} from "../../src/core/ner/extended";
import { predictEntities } from "../../src/core/ner/gliner";
import { loadGlinerBackend } from "../../src/core/ner/transformers-backend";

/**
 * The browser's larger model on a dataset, with the app's own code but the native runtime (faster).
 * Its output is the EVAL_EXTENDED of desktop.eval.ts, which joins it with the other layers.
 *   EVAL_INPUT   dataset .jsonl (id, text)     EVAL_OUTPUT  entities .jsonl
 *   EVAL_CACHE   model cache directory         EVAL_LIMIT   optional max documents
 */
const {
  EVAL_INPUT: input,
  EVAL_OUTPUT: output,
  EVAL_CACHE: cache,
  EVAL_LIMIT: limit,
} = process.env;

it.skipIf(!input || !output)("runs the browser's larger model", async () => {
  if (cache) env.cacheDir = cache;
  const backend = await loadGlinerBackend(undefined, "cpu");
  const rows: { id: string; spans: ExtendedEntity[] }[] = [];
  const docs = readFileSync(input ?? "", "utf8")
    .trim()
    .split("\n");
  for (const line of docs.slice(0, Number(limit ?? docs.length))) {
    const { id, text } = JSON.parse(line) as { id: string; text: string };
    const labels = Object.keys(EXTENDED_LABELS);
    rows.push({ id, spans: await predictEntities(text, labels, EXTENDED_THRESHOLD, backend) });
  }
  writeFileSync(output ?? "", rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
});
