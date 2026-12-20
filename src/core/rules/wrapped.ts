import type { Detector, DetectOptions } from "../detector";
import { mergeSpans } from "../merge";
import type { Span } from "../types";
import { RULES_VERSION } from "../version";
import { findRuleSpans } from "./engine";

/**
 * Values broken over two lines of a page layout.
 *
 * Text read from a PDF has a line break wherever the page has one, and a layout breaks lines
 * where it must: between "+34" and "612 345 678", and in narrow cells or long tokens even inside
 * a value ("maria.e" / "xample@example.org"). The rules alone then find the second half at most,
 * and the first half stays readable on the page.
 *
 * The text does not say whether a break was at a space or inside a word, so both readings are
 * tried: the line break as a space, and the line break removed. A value found only that way
 * covers both lines. When a break was really at a space this can cover one extra word at the end
 * of the line before ("write to" / "maria@..." covers "to" too): a few letters too many rather
 * than half a value too few.
 */

/** A line break between two characters that are not spaces. Only these are joined. */
const JOINABLE = /(?<=\S)\r?\n(?=\S)/g;

/**
 * The text with joinable line breaks removed, and where each character came from. `which`
 * picks the breaks by their number among all line breaks of the text (default: all).
 */
export function joinLines(
  text: string,
  which: (lineBreak: number) => boolean = () => true,
): { text: string; map: number[] } {
  let out = "";
  const map: number[] = [];
  let from = 0;
  let count = 0;
  let counted = 0;
  for (const m of text.matchAll(JOINABLE)) {
    // Number of this break among all of them, joinable or not.
    for (let i = counted; i < m.index; i++) if (text.charAt(i) === "\n") count++;
    counted = m.index;
    if (!which(count)) continue;
    for (let i = from; i < m.index; i++) map.push(i);
    out += text.slice(from, m.index);
    from = m.index + m[0].length;
  }
  for (let i = from; i < text.length; i++) map.push(i);
  out += text.slice(from);
  return { text: out, map };
}

/**
 * Letter-spaced text ("tracking"): pdf.js reads "m a r i a @ e x a m p l e . o r g", with a
 * space between every two letters, and no rule matches that. In a run of at least four single
 * characters, single spaces are dropped and a wider gap, which separated two words, is kept as
 * one space. Some producers (Chromium) leave no
 * wider gap between words, and their words then run together, which most rules reject: that
 * case stays a known limitation.
 */
const SPACED = /(?<!\S)\S(?: {1,3}\S){3,}(?!\S)/g;

export function collapseLetterSpacing(text: string): { text: string; map: number[] } {
  const drop = new Set<number>();
  for (const m of text.matchAll(SPACED)) {
    // Inside a run: a single space is letter spacing and goes; a wider gap is between two
    // words and becomes one space.
    for (const gap of m[0].matchAll(/ +/g)) {
      const from = m.index + gap.index + (gap[0].length > 1 ? 1 : 0);
      for (let i = from; i < m.index + gap.index + gap[0].length; i++) drop.add(i);
    }
  }
  if (drop.size === 0) return { text, map: [] };
  let out = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (drop.has(i)) continue;
    out += text.charAt(i);
    map.push(i);
  }
  return { text: out, map };
}

/**
 * A joined value can swallow the label on the next line: "e.org" / "Phone" reads as the domain
 * "e.orgPhone". A last line that starts with a capital letter is dropped again when the value
 * without it is still a whole match of the same kind.
 */
function trimLabel(text: string, span: Span): Span {
  let current = span;
  for (;;) {
    const slice = text.slice(current.start, current.end);
    const lastBreak = slice.lastIndexOf("\n");
    if (lastBreak <= 0 || !/^\p{Lu}/u.test(slice.slice(lastBreak + 1))) return current;
    const head = slice.slice(0, lastBreak).replace(/\r$/, "");
    const joinedHead = joinLines(head).text;
    const whole = findRuleSpans(joinedHead).some(
      (s) => s.type === current.type && s.start === 0 && s.end === joinedHead.length,
    );
    if (!whole) return current;
    current = { ...current, end: current.start + head.length };
  }
}

const crossesBreak = (text: string, s: Span): boolean => /[\r\n]/.test(text.slice(s.start, s.end));

function tag(spans: readonly Span[], prefix: string, factor: number): Span[] {
  return spans.map((s) => ({
    ...s,
    score: Math.round(s.score * factor * 1000) / 1000,
    ruleId: `${prefix}${s.ruleId ?? ""}`,
  }));
}

/** Rule spans that exist only when a line break is read as a space or as nothing. */
export function findWrappedSpans(text: string): Span[] {
  if (!/[\r\n]/.test(text)) return [];
  const out: Span[] = [];
  // A break read as a space keeps every offset.
  const spaced = text.replace(/[\r\n]/g, " ");
  out.push(
    ...tag(findRuleSpans(spaced), "wrapped.space:", 0.95).filter((s) => crossesBreak(text, s)),
  );
  // All breaks joined (a value over three lines), and every other break joined, in both
  // phases, so that a value's last line is not glued to the line after it ("4" / "2" / "Copy").
  const variants: ((k: number) => boolean)[] = [() => true, (k) => k % 2 === 0, (k) => k % 2 === 1];
  for (const which of variants) {
    const joined = joinLines(text, which);
    if (joined.text === text) continue;
    const mapped = findRuleSpans(joined.text).map((s) =>
      trimLabel(text, {
        ...s,
        start: joined.map[s.start] ?? s.start,
        end: (joined.map[s.end - 1] ?? s.end - 1) + 1,
      }),
    );
    out.push(...tag(mapped, "wrapped.joined:", 0.9).filter((s) => crossesBreak(text, s)));
  }
  return out;
}

/** Rule spans that exist only once letter-spaced words are joined back together. */
export function findSpacedSpans(text: string): Span[] {
  const collapsed = collapseLetterSpacing(text);
  if (collapsed.map.length === 0) return [];
  return tag(
    findRuleSpans(collapsed.text).map((s) => ({
      ...s,
      start: collapsed.map[s.start] ?? s.start,
      end: (collapsed.map[s.end - 1] ?? s.end - 1) + 1,
    })),
    "spaced:",
    0.9,
  ).filter((s) => s.end - s.start > text.slice(s.start, s.end).replace(/ /g, "").length);
}

/** The rules layer for text with a page layout (PDF): the normal rules plus wrapped values. */
export class LayoutRulesDetector implements Detector {
  readonly id = "rules.layout";
  readonly kind = "rules" as const;
  readonly version = `${RULES_VERSION}+layout1`;

  detect(text: string, options?: DetectOptions): Promise<readonly Span[]> {
    if (options?.signal?.aborted) {
      return Promise.reject(new DOMException("Detection aborted", "AbortError"));
    }
    return Promise.resolve(
      mergeSpans([...findRuleSpans(text), ...findWrappedSpans(text), ...findSpacedSpans(text)]),
    );
  }
}
