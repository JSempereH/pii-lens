import type { Detector, DetectOptions } from "../detector";
import { mergeSpans } from "../merge";
import { findRuleSpans } from "../rules";
import { findWrappedSpans } from "../rules/wrapped";
import type { Span } from "../types";
import { RULES_VERSION } from "../version";
import type { Rule } from "../rules";

/**
 * Detection for text that OCR produced. OCR makes a few mistakes that break exact patterns and
 * that a person reading the page would never make: a zero read as the letter O, a lowercase L
 * read as a capital I, an @ read as W or (, a space inserted next to an @. This layer runs the
 * normal rules on the text as read and then again on versions repaired for those mistakes.
 * Every repair keeps the length of the text, so a range found in a repaired version is a range
 * of the original, and so are the word boxes it maps to.
 */

/** A letter that OCR often returns for a digit. */
const DIGIT_LOOKALIKE: Readonly<Record<string, string>> = {
  O: "0",
  o: "0",
  Q: "0",
  D: "0",
  I: "1",
  l: "1",
  i: "1",
  "|": "1",
  Z: "2",
  S: "5",
  s: "5",
  G: "6",
  B: "8",
};

const LOOKALIKE_CLASS = /[OoQDIliZSsGB|]/;

/**
 * Repairs one token. Two cases:
 * - the head of an IBAN, two letters then two check digits: "DEO9" is DE09;
 * - a token made of digits and look-alike letters only, with at least two real digits:
 *   "O151" is 0151. A token with any other letter ("ES91", "Soho") is left alone.
 */
function repairToken(token: string): string {
  const head = /^([A-Za-z]{2})([0-9OoIlSBZ|]{2})(?![A-Za-z])/.exec(token);
  if (head?.[1] !== undefined && head[2] !== undefined && /\d/.test(head[2])) {
    return (
      head[1] +
      Array.from(head[2])
        .map((c) => DIGIT_LOOKALIKE[c] ?? c)
        .join("") +
      token.slice(4)
    );
  }
  const alnum = Array.from(token).filter((c) => /[A-Za-z0-9]/.test(c));
  const digits = alnum.filter((c) => /\d/.test(c)).length;
  const others = alnum.filter((c) => /[A-Za-z]/.test(c) && !LOOKALIKE_CLASS.test(c)).length;
  if (digits < 2 || others > 0) return token;
  return Array.from(token)
    .map((c) => (/\d/.test(c) ? c : (DIGIT_LOOKALIKE[c] ?? c)))
    .join("");
}

/** The same text with look-alike letters turned back into digits inside digit-like tokens. */
export function repairDigits(text: string): string {
  return text.replace(/\S+/g, repairToken);
}

/** Line breaks turned into spaces, so an IBAN or a phone number wrapped over two lines is one. */
export function unwrapLines(text: string): string {
  return text.replace(/[\r\n]/g, " ");
}

/** A token made of digits and the stray dots or commas OCR sprinkles into them. */
const DIGITISH = /^[\d.,]*\d[\d.,]*$/;
/** A run of such tokens needs at least this many digits before its punctuation is dropped. */
const MIN_RUN_DIGITS = 8;

/**
 * A card number read as "4111 11.11 1111. 1111" has dots that were never there. In a run of
 * digit-only tokens long enough to be a number (not "3.14" or "1,234.56" in prose) the dots and
 * commas are removed. Unlike the other repairs this one shortens the text, so it returns a map
 * from each position of the repaired text to its position in the original.
 */
export function squeezeStrayPunctuation(text: string): { text: string; map: number[] } {
  const drop = new Set<number>();
  let run: RegExpExecArray[] = [];
  const flush = (): void => {
    const digits = run.reduce((n, t) => n + (t[0].match(/\d/g) ?? []).length, 0);
    if (digits >= MIN_RUN_DIGITS)
      for (const t of run)
        for (let i = 0; i < t[0].length; i++)
          if (/[.,]/.test(t[0].charAt(i))) drop.add(t.index + i);
    run = [];
  };
  let previousEnd = -1;
  for (const token of text.matchAll(/\S+/g)) {
    const gap = previousEnd < 0 ? "" : text.slice(previousEnd, token.index);
    // A run stays inside one line and continues only across ordinary spaces.
    if (!DIGITISH.test(token[0]) || (previousEnd >= 0 && /[^ ]/.test(gap))) flush();
    if (DIGITISH.test(token[0])) run.push(token);
    previousEnd = token.index + token[0].length;
  }
  flush();
  let out = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (drop.has(i)) continue;
    out += text.charAt(i);
    map.push(i);
  }
  return { text: out, map };
}

function mapBack(spans: readonly Span[], map: readonly number[]): Span[] {
  return spans.map((s) => ({
    ...s,
    start: map[s.start] ?? s.start,
    end: (map[s.end - 1] ?? s.end - 1) + 1,
  }));
}

const LOCAL = String.raw`[\p{L}\p{N}._%+\-]{2,64}`;
const DOMAIN = String.raw`[\p{L}\p{N}\-]{1,63}(?:\.[\p{L}\p{N}\-]{1,63}){0,3}\.\p{L}{2,24}`;
const BEFORE = String.raw`(?<![\p{L}\p{N}_])`;
const AFTER = String.raw`(?![\p{L}\p{N}_])`;

const ocrEmail = (id: string, source: string, score: number): Rule => ({
  id,
  type: "EMAIL",
  pattern: new RegExp(`${BEFORE}${source}${AFTER}`, "gu"),
  refine: (m) => ({ offset: 0, length: m[0].length, score }),
});

/** Emails whose @ was damaged: an inserted space, or the @ read as another character. */
export const ocrEmailRules: readonly Rule[] = [
  ocrEmail("ocr.email.spaced", `${LOCAL}(?: @ ?| ?@ )${DOMAIN}`, 0.7),
  ocrEmail("ocr.email.at-as-symbol", `${LOCAL}[W(\\[{©&Q]${DOMAIN}`, 0.5),
  ocrEmail("ocr.email.at-lost", `${LOCAL}[(\\[{©&Q] ${DOMAIN}`, 0.5),
];

function tag(spans: readonly Span[], prefix: string, factor: number): Span[] {
  return spans.map((s) => ({
    ...s,
    score: Math.round(s.score * factor * 1000) / 1000,
    ruleId: `${prefix}${s.ruleId ?? ""}`,
  }));
}

/** All the rule spans for OCR text: as read, unwrapped, and repaired. Overlaps are for the merge to resolve. */
export function findOcrSpans(text: string): Span[] {
  const spans = findRuleSpans(text);
  const unwrapped = unwrapLines(text);
  if (unwrapped !== text) spans.push(...tag(findRuleSpans(unwrapped), "ocr.unwrapped:", 0.95));
  const repaired = repairDigits(unwrapped);
  if (repaired !== unwrapped) spans.push(...tag(findRuleSpans(repaired), "ocr.repaired:", 0.85));
  const squeezed = squeezeStrayPunctuation(repaired);
  if (squeezed.text !== repaired)
    spans.push(...mapBack(tag(findRuleSpans(squeezed.text), "ocr.squeezed:", 0.8), squeezed.map));
  spans.push(...findRuleSpans(unwrapped, ocrEmailRules));
  // A value broken inside a word at a line end ("maria.e" / "xample@...").
  spans.push(...findWrappedSpans(text).filter((s) => s.ruleId?.startsWith("wrapped.joined:")));
  return spans;
}

/** The rules layer for text read by OCR. */
export class OcrRulesDetector implements Detector {
  readonly id = "rules.ocr";
  readonly kind = "rules" as const;
  readonly version = `${RULES_VERSION}+ocr2`;

  detect(text: string, options?: DetectOptions): Promise<readonly Span[]> {
    if (options?.signal?.aborted) {
      return Promise.reject(new DOMException("Detection aborted", "AbortError"));
    }
    return Promise.resolve(mergeSpans(findOcrSpans(text)));
  }
}
