import { mergeSpans } from "./merge";
import type { EntityType, Span } from "./types";

/**
 * A value found once is looked for in the whole document.
 *
 * The models judge every mention from the words around it, so the same name can be found in a
 * letter's first line and missed in a table or a signature, or be found only in part. One mention
 * left readable undoes the others. Occurrences are compared word by word, ignoring case, accents
 * and how the words are spaced, so a name broken over two lines or set in capitals is found too.
 */

/** Dates are left out: a loose one found by a model ("May") would match ordinary words. */
const REPEATED: ReadonlySet<EntityType> = new Set([
  "PERSON",
  "EMAIL",
  "PHONE",
  "ADDRESS",
  "ORG",
  "ID_NUMBER",
  "IBAN",
  "CREDIT_CARD",
]);
/** Letters and digits a value needs. Shorter ones match too much. */
const MIN_LENGTH = 4;
/** A repeated mention is a little less certain than the one it comes from. */
const FACTOR = 0.95;

interface Token {
  readonly raw: string;
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

function tokenize(text: string): Token[] {
  return Array.from(text.matchAll(/[\p{L}\p{N}\p{M}]+/gu), (m) => ({
    raw: m[0],
    key: fold(m[0]),
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/**
 * The models also mark roles and common nouns ("the patient", "Patientin"), and searching for those
 * multiplies one false alarm by every mention. Measured on 48 clinical letters, repeating everything
 * they found cost 2 points of precision for half a point of recall, and what it got right were
 * values of several words that start and end with a capital letter. So only those are repeated, and only where the repeat has the capitals too (recall 90.8% to 91.3%,
 * precision 58.2% to 57.9%).
 */
function looksLikeName(tokens: readonly Token[]): boolean {
  const capital = (t: Token | undefined): boolean =>
    t !== undefined && /^[\p{Lu}\p{N}]/u.test(t.raw);
  return tokens.length > 1 && capital(tokens[0]) && capital(tokens[tokens.length - 1]);
}

/** What separates two words, with any white space inside a paragraph read as one space. */
function separator(text: string, a: Token, b: Token): string {
  const between = text.slice(a.end, b.start);
  return /\n\s*\n/.test(between) ? "\n\n" : between.replace(/\s+/g, " ");
}

interface Known {
  readonly words: readonly string[];
  readonly separators: readonly string[];
  readonly span: Span;
}

export function addRepeats(text: string, spans: readonly Span[]): Span[] {
  const byFirst = new Map<string, Known[]>();
  const seen = new Set<string>();
  // The most certain mention of a value is the one its repeats refer to.
  for (const span of [...spans].sort((a, b) => b.score - a.score)) {
    if (span.detector !== "rules" && span.detector !== "model") continue;
    if (span.status === "rejected" || !REPEATED.has(span.type)) continue;
    const value = text.slice(span.start, span.end);
    const tokens = tokenize(value);
    const [first] = tokens;
    if (!first || tokens.reduce((n, t) => n + t.key.length, 0) < MIN_LENGTH) continue;
    if (span.detector === "model" && !looksLikeName(tokens)) continue;
    const separators = tokens.slice(1).map((t, i) => separator(value, tokens[i] ?? t, t));
    if (separators.includes("\n\n")) continue;
    const id = JSON.stringify([tokens.map((t) => t.key), separators]);
    if (seen.has(id)) continue;
    seen.add(id);
    const list = byFirst.get(first.key) ?? [];
    list.push({ words: tokens.map((t) => t.key), separators, span });
    byFirst.set(first.key, list);
  }
  if (byFirst.size === 0) return [...spans];

  const words = tokenize(text);
  const covered = [...spans].sort((a, b) => a.start - b.start);
  let c = 0;
  const extra: Span[] = [];
  words.forEach((word, i) => {
    for (const known of byFirst.get(word.key) ?? []) {
      const last = words[i + known.words.length - 1];
      if (!last) continue;
      if (known.span.detector === "model" && !looksLikeName([word, last])) continue;
      const matches = known.words.every((w, k) => {
        const here = words[i + k];
        const before = words[i + k - 1];
        if (here?.key !== w) return false;
        return k === 0 || !before || separator(text, before, here) === known.separators[k - 1];
      });
      if (!matches) continue;
      while (c < covered.length && (covered[c]?.end ?? 0) <= word.start) c++;
      const holder = covered[c];
      if (holder && holder.start <= word.start && holder.end >= last.end) continue;
      extra.push({
        start: word.start,
        end: last.end,
        type: known.span.type,
        detector: known.span.detector,
        score: Math.round(known.span.score * FACTOR * 1000) / 1000,
        status: "pending",
        ruleId: `repeat:${known.span.ruleId?.replace(/^repeat:/, "") ?? ""}`,
      });
    }
  });
  return extra.length === 0 ? [...spans] : mergeSpans([...spans, ...extra]);
}
