import { isPunctuationWord } from "./pretokenize";

export interface WordPrediction {
  /** Character range of the word in the source text. */
  readonly start: number;
  readonly end: number;
  /** Probability per model label, in `labels` order. Sums to 1. */
  readonly probs: ArrayLike<number>;
}

export interface RawEntity {
  readonly start: number;
  readonly end: number;
  /** Model label without prefix, for example "PER". */
  readonly label: string;
  /** Mean over the entity's words of P(entity) = 1 - P(outside). */
  readonly score: number;
}

/** One threshold for every label, or one per model label (for example PER, ORG, LOC). */
export type ThresholdSpec = number | Readonly<Record<string, number>>;

export function softmax(logits: ArrayLike<number>, offset: number, length: number): number[] {
  let max = -Infinity;
  for (let i = 0; i < length; i++) max = Math.max(max, logits[offset + i] ?? -Infinity);
  const out = new Array<number>(length);
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const e = Math.exp((logits[offset + i] ?? -Infinity) - max);
    out[i] = e;
    sum += e;
  }
  for (let i = 0; i < length; i++) out[i] = (out[i] ?? 0) / sum;
  return out;
}

interface WordCall {
  readonly label: string; // "" when outside
  readonly begin: boolean; // B- prefix
  readonly pEntity: number;
}

/** Collapses B-/I- variants of each type, picks the best type, and tests the threshold. */
function callWord(
  probs: ArrayLike<number>,
  labels: readonly string[],
  threshold: ThresholdSpec,
): WordCall {
  const byType = new Map<string, { total: number; begin: number }>();
  let pEntity = 0;
  for (let i = 0; i < labels.length; i++) {
    const name = labels[i] ?? "O";
    const p = probs[i] ?? 0;
    if (name === "O") continue;
    pEntity += p;
    const type = name.slice(2);
    const slot = byType.get(type) ?? { total: 0, begin: 0 };
    slot.total += p;
    if (name.startsWith("B-")) slot.begin += p;
    byType.set(type, slot);
  }
  let bestType = "";
  let bestTotal = -1;
  for (const [type, slot] of byType) {
    if (slot.total > bestTotal) {
      bestTotal = slot.total;
      bestType = type;
    }
  }
  const limit = typeof threshold === "number" ? threshold : (threshold[bestType] ?? 0.5);
  if (bestType === "" || pEntity < limit) return { label: "", begin: false, pEntity };
  const slot = byType.get(bestType);
  return { label: bestType, begin: (slot?.begin ?? 0) > bestTotal / 2, pEntity };
}

/**
 * Turns per-word label distributions into entities.
 *
 * A word is flagged when P(entity) reaches `threshold`, not only when an entity
 * label wins the argmax: this favours recall and gives calibration (H6) a
 * continuous score. Consecutive flagged words of the same type form one entity
 * unless the model marks a new beginning (B-). Entities that start or end with
 * a punctuation-only word are trimmed.
 */
export function decodeEntities(
  words: readonly WordPrediction[],
  text: string,
  labels: readonly string[],
  threshold: ThresholdSpec,
): RawEntity[] {
  const entities: RawEntity[] = [];
  let open = null as { start: number; end: number; label: string; scores: number[] } | null;

  const close = (): void => {
    if (open) {
      const score = open.scores.reduce((a, b) => a + b, 0) / open.scores.length;
      entities.push({ start: open.start, end: open.end, label: open.label, score });
      open = null;
    }
  };

  for (const w of words) {
    const call = callWord(w.probs, labels, threshold);
    if (call.label === "") {
      close();
      continue;
    }
    if (open?.label === call.label && !call.begin) {
      // Punctuation inside an entity is kept ("J. Smith"); trailing punctuation is trimmed below.
      open.end = w.end;
      open.scores.push(call.pEntity);
      continue;
    }
    close();
    const punctuation = isPunctuationWord(text.slice(w.start, w.end));
    if (punctuation) continue; // never start an entity on punctuation
    open = { start: w.start, end: w.end, label: call.label, scores: [call.pEntity] };
  }
  close();

  return entities
    .map((e) => trimTrailingPunctuation(e, text))
    .filter((e): e is RawEntity => e !== null);
}

function trimTrailingPunctuation(e: RawEntity, text: string): RawEntity | null {
  let end = e.end;
  while (end > e.start && isPunctuationWord(text.slice(end - 1, end))) end--;
  return end > e.start ? { ...e, end } : null;
}
