import { IBAN_LENGTHS, ibanChecksum, ibanShapeOk, luhn } from "./validators";
import { digitsOf, NA, NB, type Rule, type RuleHit } from "./types";

/**
 * Walk `raw` and return the offset just after the `count`-th alphanumeric
 * character, or -1 if there are fewer than `count`.
 */
function endAfterAlnum(raw: string, count: number): number {
  let seen = 0;
  for (let i = 0; i < raw.length; i++) {
    if (/[A-Za-z0-9]/.test(raw.charAt(i))) {
      seen++;
      if (seen === count) return i + 1;
    }
  }
  return -1;
}

/**
 * A separator between the characters of a number: a space or a dash, or a line break with an
 * optional space before it. Text taken from a PDF breaks lines where the page did, so a value can
 * wrap ("ES91 2100 0418 4502 0005" / "1332"). A wrapped value is only accepted when its checksum
 * passes: a line break between two unrelated numbers must not join them.
 */
const SEP = String.raw`(?:[ \-]| ?\n)?`;

export const ibanRule: Rule = {
  id: "iban.mod97",
  type: "IBAN",
  pattern: new RegExp(String.raw`${NB}[A-Za-z]{2}\d{2}(?:${SEP}[A-Za-z0-9]){11,30}`, "gu"),
  refine: (m) => {
    const raw = m[0];
    const country = raw.slice(0, 2).toUpperCase();
    const expected = IBAN_LENGTHS[country];
    const compact = (n: number): string =>
      raw.slice(0, endAfterAlnum(raw, n)).replace(/[\s-]/g, "");

    if (expected !== undefined) {
      const end = endAfterAlnum(raw, expected);
      if (end < 0) return null;
      const iban = compact(expected);
      if (ibanChecksum(iban)) return { offset: 0, length: end, score: 1 };
      // Structure matches but the checksum fails: likely a typo or OCR error. Keep
      // it at low confidence, but only for clean uppercase input with a clear end.
      const next = m.input.charAt(m.index + end);
      const clean =
        raw.slice(0, 2) === country &&
        !/[A-Za-z0-9]/.test(next) &&
        !raw.slice(0, end).includes("\n");
      return clean && ibanShapeOk(iban) ? { offset: 0, length: end, score: 0.5 } : null;
    }

    for (let n = 15; n <= 34; n++) {
      const end = endAfterAlnum(raw, n);
      if (end < 0) break;
      if (ibanChecksum(compact(n))) return { offset: 0, length: end, score: 0.9 };
    }
    return null;
  },
};

const CARD_GROUPS = /^(?:\d{4}([ -])\d{4}\1\d{4}\1\d{1,4}|\d{4}([ -])\d{6}\2\d{4,5})$/;
/** Visa, Mastercard (51-55, 2221-2720), American Express, Discover, Diners, JCB, UnionPay. */
const CARD_BRAND = /^(?:4|5[1-5]|2[2-7]|3[0-9]|6011|65|62)/;

export const creditCardRule: Rule = {
  id: "card.luhn",
  type: "CREDIT_CARD",
  pattern: new RegExp(String.raw`${NB}\d(?:${SEP}\d){12,18}${NA}`, "gu"),
  refine: (m) => {
    const hit = cardHit(m[0]);
    if (hit || !m[0].includes("\n")) return hit;
    // A wrapped match that fails: judge the first line alone, as if the line break ended it.
    const first = m[0].slice(0, m[0].indexOf("\n")).trimEnd();
    return cardHit(first);
  },
};

function cardHit(raw: string): RuleHit | null {
  const digits = digitsOf(raw);
  if (digits.length < 13 || digits.length > 19) return null;
  if (!/^[2-6]/.test(digits)) return null;
  if (luhn(digits)) return { offset: 0, length: raw.length, score: 1 };
  if (raw.includes("\n")) return null;
  // No valid checksum: a typo, an OCR error, or a made-up number. Keep it at low confidence, but
  // only when it is written the way cards are (groups of four, or 4-6-5 for American Express)
  // and starts like a known brand. A bare run of digits without a checksum is far too common.
  return CARD_GROUPS.test(raw) && CARD_BRAND.test(digits)
    ? { offset: 0, length: raw.length, score: 0.5 }
    : null;
}

export const financialRules: readonly Rule[] = [ibanRule, creditCardRule];
