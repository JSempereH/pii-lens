import type { Span } from "../types";
import { decodeEntities, softmax, type ThresholdSpec, type WordPrediction } from "./decode";
import { endBeforeFormLabel } from "./form-labels";
import { DEFAULT_THRESHOLD, LABEL_TO_TYPE } from "./model";
import { pretokenize } from "./pretokenize";
import { isPlausibleModelSpan } from "./plausible";
import { recaseWord, titleCase, wordCasings, type RecaseMode } from "./recase";
import { planWindows } from "./windows";

/**
 * What the engine needs from a model runtime. The worker implements it with
 * transformers.js and onnxruntime-web; tests implement it with fakes, so the
 * alignment, windowing and decoding logic is verified without a model.
 */
export interface NerBackend {
  /** Model labels in logit order, for example ["O", "B-DATE", ...]. */
  readonly labels: readonly string[];
  /** Maximum sequence length including [CLS] and [SEP]. */
  readonly maxSequence: number;
  readonly clsId: number;
  readonly sepId: number;
  /** Word piece ids of a single pre-split word, without special tokens. */
  encodeWord(word: string): readonly number[];
  /** Runs one sequence and returns logits, row-major `[tokens][labels]`. */
  infer(ids: readonly number[]): Promise<ArrayLike<number>>;
}

export interface EngineOptions {
  readonly signal?: AbortSignal | undefined;
  readonly threshold?: ThresholdSpec;
  /** Tokens shared between consecutive windows. */
  readonly overlap?: number;
  /** How to treat all-lowercase and all-uppercase text. Default "auto". */
  readonly recase?: RecaseMode;
}

const DEFAULT_OVERLAP = 32;

export interface WordScore extends WordPrediction {
  /** P(entity) = 1 - P(outside) for the word, from the window that owns it. */
  readonly pEntity: number;
}

/**
 * Runs the model over the whole text and returns a label distribution per word.
 * This is the shared first half of detection; calibration (milestone 6) and the
 * evaluation harness use the scores directly.
 */
export async function predictWords(
  text: string,
  backend: NerBackend,
  options: EngineOptions = {},
): Promise<WordScore[]> {
  const words = pretokenize(text);
  if (words.length === 0) return [];

  const mode = options.recase ?? "auto";
  const casings = wordCasings(text, words, mode);
  const read = (i: number): string => text.slice(words[i]?.start, words[i]?.end);
  const pieces = words.map((_, i) =>
    backend.encodeWord(recaseWord(read(i), casings[i] ?? "cased")),
  );
  const first = await scorePass(words, pieces, backend, options);
  if (mode !== "aggressive") return first;

  // Aggressive: also read every lowercase word in Title Case, and keep, per word, whichever
  // reading finds more entity. It catches a lowercase name inside a normally cased sentence
  // ("Hola, soy maria sanchez y vivo en Madrid"), at a cost in precision on ordinary text.
  const second = await scorePass(
    words,
    words.map((_, i) =>
      backend.encodeWord(
        casings[i] === "cased" && read(i) === read(i).toLowerCase()
          ? titleCase(read(i))
          : recaseWord(read(i), casings[i] ?? "cased"),
      ),
    ),
    backend,
    options,
  );
  return first.map((w, i) => {
    const other = second[i];
    return other && other.pEntity > w.pEntity ? other : w;
  });
}

/** One model pass over already encoded words: windows, inference, per-word distributions. */
async function scorePass(
  words: readonly { readonly start: number; readonly end: number }[],
  pieces: readonly (readonly number[])[],
  backend: NerBackend,
  options: EngineOptions,
): Promise<WordScore[]> {
  const budget = backend.maxSequence - 2;
  const plan = planWindows(
    pieces.map((p) => p.length),
    budget,
    options.overlap ?? DEFAULT_OVERLAP,
  );
  const numLabels = backend.labels.length;

  // Per window: label distribution of the first word piece of each word.
  const perWindow: Map<number, number[]>[] = [];
  for (const win of plan.windows) {
    options.signal?.throwIfAborted();
    const ids: number[] = [backend.clsId];
    const firstPiece = new Map<number, number>();
    for (let wi = win.first; wi < win.end; wi++) {
      const p = pieces[wi] ?? [];
      if (p.length === 0) continue;
      firstPiece.set(wi, ids.length);
      for (const id of p) {
        if (ids.length > budget) break;
        ids.push(id);
      }
    }
    ids.push(backend.sepId);
    const logits = await backend.infer(ids);
    const dists = new Map<number, number[]>();
    for (const [wi, row] of firstPiece) dists.set(wi, softmax(logits, row * numLabels, numLabels));
    perWindow.push(dists);
  }

  const outside = backend.labels.indexOf("O");
  return words.map((w, wi) => {
    const dist = perWindow[plan.owner[wi] ?? 0]?.get(wi);
    const probs = dist ?? backend.labels.map((_, i) => (i === outside ? 1 : 0));
    return { start: w.start, end: w.end, probs, pEntity: 1 - (probs[outside] ?? 0) };
  });
}

export async function detectEntities(
  text: string,
  backend: NerBackend,
  options: EngineOptions = {},
): Promise<Span[]> {
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const predictions = await predictWords(text, backend, options);
  const spans: Span[] = [];
  for (const e of decodeEntities(predictions, text, backend.labels, threshold)) {
    const type = LABEL_TO_TYPE[e.label];
    if (type === undefined) continue;
    const keepLowercase = options.recase === "aggressive";
    if (!isPlausibleModelSpan(text, e.start, e.end, type, { keepLowercase })) continue;
    // After the check above, so that a shortened name is never dropped for being short.
    const end = endBeforeFormLabel(text, e.start, e.end);
    if (end === e.start) continue;
    spans.push({
      start: e.start,
      end,
      type,
      detector: "model",
      score: Math.round(e.score * 1000) / 1000,
      status: "pending",
    });
  }
  return spans;
}
