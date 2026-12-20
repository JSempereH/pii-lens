import type { Casing } from "../casing";

/**
 * The model is cased, so it finds names by their capital letters. For text that has
 * none (all lowercase) or only capitals (all uppercase) the words are shown to the
 * model in Title Case instead. This changes only what the model reads: offsets,
 * spans and the text the user sees are untouched, and the result is still a
 * recall-first guess, not a guarantee (see docs/results.md).
 */
export type RecaseMode = "auto" | "aggressive" | "off";

/** First letter upper, the rest lower: "ORTEGA" and "ortega" both become "Ortega". */
export function titleCase(word: string): string {
  const chars = Array.from(word.toLowerCase());
  const first = chars[0];
  return first === undefined ? word : first.toUpperCase() + chars.slice(1).join("");
}

/** Letters after the first one a sentence must have before its casing means anything. */
const MIN_LOWER_LETTERS = 3;
const MIN_UPPER_LETTERS = 12;
/** Share of capitals (after the first letter) under which a sentence counts as lowercase. */
const LOWER_RATIO = 0.03;
const UPPER_RATIO = 0.85;

/**
 * Casing of one sentence. The first letter is ignored, since every sentence starts with a
 * capital: "hola, soy maria sanchez" and "Hola, soy maria sanchez" are both lowercase text.
 */
export function classifySentence(sentence: string): Casing {
  let upper = 0;
  let lower = 0;
  let skippedFirst = false;
  for (const ch of sentence) {
    const isUpper = /\p{Lu}/u.test(ch);
    const isLower = !isUpper && /\p{Ll}/u.test(ch);
    if (!isUpper && !isLower) continue;
    if (!skippedFirst) {
      skippedFirst = true;
      continue;
    }
    if (isUpper) upper++;
    else lower++;
  }
  const total = upper + lower;
  if (total >= MIN_LOWER_LETTERS && upper / total <= LOWER_RATIO) return "lowercase";
  if (total >= MIN_UPPER_LETTERS && upper / total >= UPPER_RATIO) return "uppercase";
  return "cased";
}

/**
 * The casing treatment of each word, decided sentence by sentence (a line break or a
 * sentence end starts a new one). Deciding for the whole text missed a lowercase name inside
 * a short note or a mixed document, and needed a minimum length that a short phrase such as
 * "maria sanchez" never reaches.
 */
export function wordCasings(
  text: string,
  words: readonly { readonly start: number }[],
  mode: RecaseMode,
): Casing[] {
  if (mode === "off") return words.map(() => "cased"); // "aggressive" decides the same way and adds a second reading in the engine
  const out: Casing[] = [];
  let w = 0;
  for (const line of text.matchAll(/[^\n]+/g)) {
    // Sentence ends: . ! ? followed by space, plus the line itself.
    let from = line.index;
    const pieces = line[0].split(/(?<=[.!?])\s+/);
    for (const piece of pieces) {
      const start = text.indexOf(piece, from);
      const end = start + piece.length;
      from = end;
      const plan = classifySentence(piece);
      while (w < words.length && (words[w]?.start ?? Infinity) < end) {
        out.push(plan);
        w++;
      }
    }
  }
  while (out.length < words.length) out.push("cased");
  return out;
}

export function recaseWord(word: string, plan: Casing): string {
  return plan === "cased" ? word : titleCase(word);
}
