import type { EntityType } from "../types";

/**
 * Cheap checks that drop model spans which are almost never PII, found by looking at where the
 * model's false positives come from on independent data (docs/limitations.md, "Independent
 * data"). The model fires on lowercase common words, on two-letter fragments and on short
 * all-caps abbreviations such as lab values or form labels. Together they cost at most
 * 0.2 points of recall on three corpora and removed mostly spans the corpora do not label.
 */

/** A letter that is uppercase somewhere in `s`. */
const hasUpper = (s: string): boolean => /\p{Lu}/u.test(s);
const hasLetter = (s: string): boolean => /\p{L}/u.test(s);

/** Whether the line around [start, end) has a capital letter outside the span itself. */
function casedLine(text: string, start: number, end: number): boolean {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const nl = text.indexOf("\n", end);
  const to = nl === -1 ? text.length : nl;
  return hasUpper(text.slice(from, start)) || hasUpper(text.slice(end, to));
}

export interface PlausibleOptions {
  /**
   * The aggressive profiles read lowercase words as names on purpose ("soy maria sanchez"), so
   * the lowercase rule must not run there.
   */
  readonly keepLowercase: boolean;
}

export function isPlausibleModelSpan(
  text: string,
  start: number,
  end: number,
  type: EntityType,
  { keepLowercase }: PlausibleOptions,
): boolean {
  const value = text.slice(start, end).trim();
  const oneWord = !/\s/u.test(value);
  // A fragment of one or two characters is not a name, organization or place. Initials of a
  // person ("J.") are the exception, so people are left alone.
  if (type !== "PERSON" && value.length <= 2) return false;
  // "UAT", "HR", "CBC", "GFR": short all-caps abbreviations are mostly labels and lab values.
  if ((type === "ORG" || type === "ADDRESS") && oneWord && value.length <= 4) {
    if (value === value.toUpperCase() && hasLetter(value)) return false;
  }
  // A lowercase organization or place in a line that otherwise has capitals ("gauche",
  // "thorax"): the model is reading ordinary words as names. People are exempt, because a
  // lowercase name next to normal text ("soy carmen") is something the model is meant to find,
  // and a line with no capitals at all is left to the recasing.
  if (!keepLowercase && type !== "PERSON" && hasLetter(value) && value === value.toLowerCase()) {
    if (casedLine(text, start, end)) return false;
  }
  return true;
}
