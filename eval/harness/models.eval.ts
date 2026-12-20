import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { AutoTokenizer, env } from "@huggingface/transformers";
import * as ort from "onnxruntime-node";
import { expect, it } from "vitest";
import { mergeSpans } from "../../src/core/merge";
import { detectEntities, type NerBackend } from "../../src/core/ner/engine";
import { LABEL_TO_TYPE } from "../../src/core/ner/model";
import { loadTransformersBackend } from "../../src/core/ner/transformers-backend";
import { RulesDetector } from "../../src/core/rules";
import type { EntityType, Span } from "../../src/core/types";
import { decodeEntities } from "../../src/core/ner/decode";
import { predictWords } from "../../src/core/ner/engine";

/**
 * Model comparison harness (study only, never shipped). Same output format as run.eval.ts, so
 * the Python scorer can treat any model like the current one.
 *   EVAL_INPUT, EVAL_OUTPUT   dataset and predictions (.jsonl)
 *   EVAL_MODEL                distilbert | rampart | newmean
 *   EVAL_MODEL_DIR            local directory with the files of rampart or newmean
 *   EVAL_CACHE                cache directory of the current model (distilbert)
 *   EVAL_PREMASK              1 to hide rule-validated values from the model (rules first)
 *   EVAL_THRESHOLD            optional decision threshold (default 0.5)
 *   EVAL_RECASE               auto to read lowercase/uppercase text in Title Case (rampart, newmean; default off)
 *   EVAL_LIMIT                optional max documents
 */
const input = process.env.EVAL_INPUT;
const output = process.env.EVAL_OUTPUT;
const which = process.env.EVAL_MODEL ?? "distilbert";
const premask = process.env.EVAL_PREMASK === "1";

/** Model label (after B-/I-) to our type. Labels that are not PII for this tool are dropped. */
const MAPS: Record<string, Record<string, EntityType>> = {
  rampart: {
    GIVEN_NAME: "PERSON",
    SURNAME: "PERSON",
    EMAIL: "EMAIL",
    PHONE: "PHONE",
    URL: "URL",
    BANK_ACCOUNT: "IBAN",
    GOVERNMENT_ID: "ID_NUMBER",
    PASSPORT: "ID_NUMBER",
    TAX_ID: "ID_NUMBER",
    DRIVERS_LICENSE: "ID_NUMBER",
    BUILDING_NUMBER: "ADDRESS",
    STREET_NAME: "ADDRESS",
    SECONDARY_ADDRESS: "ADDRESS",
    CITY: "ADDRESS",
    STATE: "ADDRESS",
    ZIP_CODE: "ADDRESS",
  },
  newmean: {
    PERSON: "PERSON",
    PERSON_L2: "PERSON",
    EMAIL: "EMAIL",
    PHONE: "PHONE",
    ADDRESS: "ADDRESS",
    ID_NUMBER: "ID_NUMBER",
    FINANCIAL: "IBAN",
    ORG: "ORG",
    URL: "URL",
    URL_L2: "URL",
    DATE_OF_BIRTH: "DATE",
  },
  distilbert: LABEL_TO_TYPE,
};

async function loadLocal(dir: string, maxSequence: number): Promise<NerBackend> {
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = resolve(dir, "..");
  const name = dir.split("/").filter(Boolean).at(-1) ?? "";
  const tokenizer = await AutoTokenizer.from_pretrained(name);
  const cfg = JSON.parse(readFileSync(resolve(dir, "config.json"), "utf8")) as {
    id2label: Record<string, string>;
  };
  const labels = Object.keys(cfg.id2label)
    .map(Number)
    .sort((a, b) => a - b)
    .map((i) => cfg.id2label[String(i)] ?? "O");
  const file = resolve(dir, "onnx/model_q4.onnx");
  const session = await ort.InferenceSession.create(file, { executionProviders: ["cpu"] });
  const special = tokenizer as unknown as { cls_token?: string; bos_token?: string };
  const cls: string = special.cls_token ?? special.bos_token ?? "[CLS]";
  const clsId: unknown = tokenizer.convert_tokens_to_ids(cls);
  const sepId: unknown = tokenizer.sep_token_id || tokenizer.convert_tokens_to_ids("[SEP]");
  if (typeof clsId !== "number" || typeof sepId !== "number")
    throw new Error("missing special tokens");
  return {
    labels,
    maxSequence,
    clsId,
    sepId,
    encodeWord: (word) => tokenizer.encode(word, { add_special_tokens: false }),
    infer: async (ids) => {
      const n = ids.length;
      const feeds: Record<string, ort.Tensor> = {
        input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, n]),
        attention_mask: new ort.Tensor("int64", new BigInt64Array(n).fill(1n), [1, n]),
      };
      if (session.inputNames.includes("token_type_ids"))
        feeds.token_type_ids = new ort.Tensor("int64", new BigInt64Array(n), [1, n]);
      const out = await session.run(feeds);
      const first = out[session.outputNames[0] ?? ""];
      return first?.data as Float32Array;
    },
  };
}

/** Replaces each rule span by a placeholder word; maps model spans back to the original text. */
function maskRules(text: string, rules: readonly Span[]) {
  const pick = rules
    .filter((s) => s.score >= 0.9)
    .sort((a, b) => a.start - b.start)
    .filter((s, i, a) => i === 0 || s.start >= (a[i - 1]?.end ?? 0));
  interface Seg {
    from: number;
    to: number;
    orig: number;
    /** Length in the original text for a placeholder, undefined for copied text. */
    hidden?: number;
  }
  let out = "";
  let last = 0;
  const segs: Seg[] = [];
  const copy = (upto: number): void => {
    if (upto > last) {
      segs.push({ from: out.length, to: out.length + (upto - last), orig: last });
      out += text.slice(last, upto);
    }
  };
  for (const s of pick) {
    copy(s.start);
    segs.push({ from: out.length, to: out.length + 4, orig: s.start, hidden: s.end - s.start });
    out += "xxxx";
    last = s.end;
  }
  copy(text.length);
  const back = (pos: number, isEnd: boolean): number | null => {
    for (const g of segs) {
      const inside = isEnd ? g.from < pos && pos <= g.to : g.from <= pos && pos < g.to;
      if (!inside) continue;
      if (g.hidden === undefined) return g.orig + (pos - g.from);
      if (!isEnd && pos === g.from) return g.orig;
      if (isEnd && pos === g.to) return g.orig + g.hidden;
      return null;
    }
    return null;
  };
  return { out, back };
}

function mergeAdjacent(spans: Span[], text: string): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const res: Span[] = [];
  for (const s of sorted) {
    const p = res.at(-1);
    if (p?.type === s.type && s.start - p.end <= 1 && text.slice(p.end, s.start).trim() === "")
      res[res.length - 1] = { ...p, end: s.end };
    else res.push(s);
  }
  return res;
}

const slim = (s: Span) => ({
  s: s.start,
  e: s.end,
  t: s.type,
  d: s.detector,
  p: s.score,
  r: s.ruleId ?? null,
});

it.skipIf(!input || !output)("compares", async () => {
  const docs = readFileSync(input ?? "", "utf8")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as { id: string; text: string });
  const limit = Number(process.env.EVAL_LIMIT ?? docs.length);
  const threshold = process.env.EVAL_THRESHOLD ? Number(process.env.EVAL_THRESHOLD) : 0.5;
  const rules = new RulesDetector();
  const map = MAPS[which] ?? {};
  let backend: NerBackend;
  const t0 = performance.now();
  if (which === "distilbert") {
    if (process.env.EVAL_CACHE) env.cacheDir = process.env.EVAL_CACHE;
    backend = await loadTransformersBackend({ device: "cpu", dtype: "q8" });
  } else {
    backend = await loadLocal(process.env.EVAL_MODEL_DIR ?? "", which === "newmean" ? 256 : 512);
  }
  const loadMs = performance.now() - t0;
  writeFileSync(output ?? "", "");

  for (const doc of docs.slice(0, limit)) {
    const a = performance.now();
    const ruleSpans = [...(await rules.detect(doc.text))];
    const b = performance.now();
    let modelSpans: Span[];
    const view = premask ? maskRules(doc.text, ruleSpans) : null;
    const text = view ? view.out : doc.text;
    if (which === "distilbert") {
      modelSpans = await detectEntities(text, backend, { threshold });
    } else {
      const preds = await predictWords(text, backend, {
        recase: process.env.EVAL_RECASE === "auto" ? "auto" : "off",
      });
      const raw = decodeEntities(preds, text, backend.labels, threshold);
      modelSpans = raw.flatMap((e) => {
        const type = map[e.label];
        return type
          ? [
              {
                start: e.start,
                end: e.end,
                type,
                detector: "model" as const,
                score: e.score,
                status: "pending" as const,
              },
            ]
          : [];
      });
      modelSpans = mergeAdjacent(modelSpans, text);
    }
    if (view) {
      modelSpans = modelSpans.flatMap((s) => {
        const st = view.back(s.start, false);
        const en = view.back(s.end, true);
        return st !== null && en !== null && en > st ? [{ ...s, start: st, end: en }] : [];
      });
    }
    const c = performance.now();
    const merged = mergeSpans([...ruleSpans, ...modelSpans]);
    appendFileSync(
      output ?? "",
      JSON.stringify({
        id: doc.id,
        rules: ruleSpans.map(slim),
        model: modelSpans.map(slim),
        merged: merged.map(slim),
        ms: { rules: b - a, model: c - b },
      }) + "\n",
    );
  }
  appendFileSync(output ?? "", JSON.stringify({ meta: { which, premask, loadMs } }) + "\n");
  expect(true).toBe(true);
});
