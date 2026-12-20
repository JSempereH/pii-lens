/**
 * The NER model is cased: it relies on capital letters to recognise names. The
 * evaluation (docs/results.md) shows it finds almost no names in all-lowercase
 * text and many fewer in all-uppercase text, and that no threshold fixes this.
 * So the app detects such text and says so instead of reporting a confident
 * "nothing found".
 */
export type Casing = "cased" | "lowercase" | "uppercase";

/** Fewer cased letters than this and the ratio means nothing. */
const MIN_LETTERS = 40;

export function classifyCasing(text: string): Casing {
  let upper = 0;
  let lower = 0;
  for (const ch of text) {
    if (/\p{Lu}/u.test(ch)) upper++;
    else if (/\p{Ll}/u.test(ch)) lower++;
  }
  const total = upper + lower;
  if (total < MIN_LETTERS) return "cased";
  const ratio = upper / total;
  if (ratio < 0.01) return "lowercase";
  if (ratio > 0.85) return "uppercase";
  return "cased";
}
