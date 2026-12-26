import type { ExtendedEntity } from "./extended";

/**
 * What the GLiNER span model needs around the network, for the browser. A port of
 * desktop/gliner/src/lib.rs, which explains each step; both are checked against what the Python
 * package returns (desktop/gliner/tests/fixtures/parity.json). The network itself is injected.
 */
export interface GlinerInputs {
  readonly inputIds: readonly number[];
  /** For the first sub-token of each word, its number from 1. Zero elsewhere. */
  readonly wordsMask: readonly number[];
  readonly words: number;
  /** First and last word of every candidate span, `MAX_WIDTH` spans per word. */
  readonly spanIdx: readonly number[];
  readonly spanMask: readonly boolean[];
}

export interface GlinerBackend {
  readonly clsId: number;
  readonly sepId: number;
  /** Token ids of one word, without special tokens. */
  encodeWord(word: string): readonly number[];
  /** Logits of shape [words, MAX_WIDTH, labels], flattened. */
  infer(inputs: GlinerInputs): Promise<Float32Array>;
}

export const CHUNK_CHARS = 1000;
export const CHUNK_OVERLAP = 150;
export const MAX_WIDTH = 12;
const MAX_WORDS = 384;
const WORDS_OVERLAP = 48;

type Range = readonly [number, number];
interface Word {
  readonly text: string;
  /** Code points from the start of the piece. */
  readonly start: number;
  readonly end: number;
}
/** First word, last word, label, score. */
type Candidate = readonly [number, number, number, number];

/** Pieces of at most `size` code points, cut at a newline or space, overlapping by about `overlap`. */
export function chunks(text: readonly string[], size: number, overlap: number): Range[] {
  const n = text.length;
  const out: Range[] = [];
  let start = 0;
  while (start < n) {
    let end = Math.min(n, start + size);
    if (end < n) {
      let cut = end - 1;
      while (cut >= start + size / 2 && text[cut] !== "\n" && text[cut] !== " ") cut--;
      if (cut >= start + size / 2) end = cut;
    }
    out.push([start, end]);
    if (end >= n) break;
    let space = Math.max(0, end - overlap);
    while (space < end && text[space] !== " ") space++;
    start = space < end && space > start ? space + 1 : end;
  }
  return out;
}

/** Ranges of at most `size` words that together cover `n`. */
export function wordWindows(n: number, size = MAX_WORDS, overlap = WORDS_OVERLAP): Range[] {
  const out: Range[] = [];
  for (let start = 0; start < n; start += size - overlap) {
    const end = Math.min(n, start + size);
    out.push([start, end]);
    if (end === n) break;
  }
  return out;
}

export function splitWords(piece: string): Word[] {
  const out: Word[] = [];
  let unit = 0;
  let point = 0;
  const pointAt = (target: number): number => {
    while (unit < target) {
      unit += (piece.codePointAt(unit) ?? 0) > 0xffff ? 2 : 1;
      point++;
    }
    return point;
  };
  for (const m of piece.matchAll(/[\p{L}\p{N}_]+(?:[-_][\p{L}\p{N}_]+)*|\S/gu)) {
    const start = pointAt(m.index);
    out.push({ text: m[0], start, end: pointAt(m.index + m[0].length) });
  }
  return out;
}

/** Best score first; a span that overlaps one already kept is dropped. Ordered by first word. */
export function greedy(candidates: readonly Candidate[]): Candidate[] {
  const kept: Candidate[] = [];
  for (const c of [...candidates].sort((a, b) => b[3] - a[3]))
    if (!kept.some((k) => c[0] <= k[1] && k[0] <= c[1])) kept.push(c);
  return kept.sort((a, b) => a[0] - b[0]);
}

function buildInputs(
  words: readonly Word[],
  labels: readonly string[],
  backend: GlinerBackend,
): GlinerInputs {
  const inputIds = [backend.clsId];
  const wordsMask = [0];
  const add = (text: string, number: number): void => {
    backend.encodeWord(text).forEach((id, i) => {
      inputIds.push(id);
      wordsMask.push(i === 0 ? number : 0);
    });
  };
  for (const label of labels) {
    add("<<ENT>>", 0);
    add(label, 0);
  }
  add("<<SEP>>", 0);
  words.forEach((w, i) => {
    add(w.text, i + 1);
  });
  inputIds.push(backend.sepId);
  wordsMask.push(0);

  const spanIdx: number[] = [];
  const spanMask: boolean[] = [];
  for (let i = 0; i < words.length; i++)
    for (let k = 0; k < MAX_WIDTH; k++) {
      spanIdx.push(i, i + k);
      spanMask.push(i + k < words.length);
    }
  return { inputIds, wordsMask, words: words.length, spanIdx, spanMask };
}

function decode(logits: Float32Array, n: number, labels: number, threshold: number): Candidate[] {
  if (logits.length !== n * MAX_WIDTH * labels)
    throw new Error(`Unexpected model output size ${String(logits.length)}`);
  const out: Candidate[] = [];
  for (let i = 0; i < n; i++)
    for (let k = 0; k < MAX_WIDTH && i + k < n; k++)
      for (let c = 0; c < labels; c++) {
        const p = 1 / (1 + Math.exp(-(logits[(i * MAX_WIDTH + k) * labels + c] ?? -Infinity)));
        if (p > threshold) out.push([i, i + k, c, p]);
      }
  return greedy(out);
}

/** An entity in code points from the start of its piece. */
export type PieceResult = readonly ExtendedEntity[];

export interface GlinerOptions {
  readonly signal?: AbortSignal;
  /** Called before the first piece and after each one. */
  readonly onPiece?: (done: number, total: number) => void;
  /** Results by piece, kept by the caller: after an edit only the pieces that changed run again. */
  readonly cache?: Map<string, PieceResult>;
}
const MAX_CACHED = 400;

/** Entities of `labels` in `text` scoring above `threshold`, with UTF-16 offsets. */
export async function predictEntities(
  text: string,
  labels: readonly string[],
  threshold: number,
  backend: GlinerBackend,
  { signal, onPiece, cache }: GlinerOptions = {},
): Promise<ExtendedEntity[]> {
  const chars = Array.from(text);
  const units = [0];
  for (const c of chars) units.push((units[units.length - 1] ?? 0) + c.length);
  const pieces = chunks(chars, CHUNK_CHARS, CHUNK_OVERLAP);
  const out: ExtendedEntity[] = [];
  onPiece?.(0, pieces.length);
  for (const [at, [from, to]] of pieces.entries()) {
    signal?.throwIfAborted();
    const piece = chars.slice(from, to).join("");
    const key = JSON.stringify([threshold, labels, piece]);
    let found = cache?.get(key);
    if (!found) {
      const words = splitWords(piece);
      const entities: ExtendedEntity[] = [];
      for (const [first, last] of wordWindows(words.length)) {
        signal?.throwIfAborted();
        const part = words.slice(first, last);
        const logits = await backend.infer(buildInputs(part, labels, backend));
        for (const [s, e, c, score] of decode(logits, part.length, labels.length, threshold))
          entities.push({
            start: part[s]?.start ?? 0,
            end: part[e]?.end ?? 0,
            label: labels[c] ?? "",
            score,
          });
      }
      found = entities;
    }
    if (cache) {
      // The most recently used go last, so the first ones are the oldest.
      cache.delete(key);
      cache.set(key, found);
      const oldest = cache.keys().next().value;
      if (cache.size > MAX_CACHED && oldest !== undefined) cache.delete(oldest);
    }
    for (const e of found)
      out.push({ ...e, start: units[from + e.start] ?? 0, end: units[from + e.end] ?? 0 });
    onPiece?.(at + 1, pieces.length);
  }
  return out;
}
