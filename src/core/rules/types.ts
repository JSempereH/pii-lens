import type { EntityType } from "../types";

/** A validated hit, relative to the start of the regex match. */
export interface RuleHit {
  readonly offset: number;
  readonly length: number;
  /** Confidence in [0, 1]. 1 only when a checksum validated the value. */
  readonly score: number;
}

/** Languages a rule pack covers. Rules without `locales` are language independent. */
export const LOCALES = ["en", "es", "de", "fr"] as const;
export type Locale = (typeof LOCALES)[number];

/**
 * Nearby words that make a hit more likely (a "context recognizer", as in Presidio).
 * Words are matched whole, case and accent insensitively, inside a window of
 * characters around the hit.
 */
export interface ContextSpec {
  readonly words: readonly string[];
  /** Characters before the hit to search. Default 30. */
  readonly before?: number;
  /** Characters after the hit to search. Default 0. */
  readonly after?: number;
  /** Added to the score when a word is present, never reaching 1 (1 means checksum). Default 0.15. */
  readonly boost?: number;
}

export interface Rule {
  /** Stable identifier, recorded in audit reports. */
  readonly id: string;
  readonly type: EntityType;
  /** Must use the `g` and `u` flags. Compiled once, cloned per run. */
  readonly pattern: RegExp;
  /** Which languages this rule is for. Absent means all. Used to build locale packs. */
  readonly locales?: readonly Locale[];
  /** Raises the score when one of the words is nearby. */
  readonly context?: ContextSpec;
  /** When true the rule only produces a hit if a context word is nearby (for loose shapes). */
  readonly requireContext?: boolean;
  /** Validate and optionally trim a candidate. Return null to reject it. */
  refine(match: RegExpExecArray): RuleHit | null;
}

/** Group `i` of a match, or an empty string when the group did not participate. */
export function group(match: RegExpExecArray, i: number): string {
  return match[i] ?? "";
}

export function whole(match: RegExpExecArray, score: number): RuleHit {
  return { offset: 0, length: match[0].length, score };
}

/** Lookarounds used instead of `\b`, which is ASCII-only in JavaScript. */
export const NB = String.raw`(?<![\p{L}\p{N}_])`;
export const NA = String.raw`(?![\p{L}\p{N}_])`;

export function digitsOf(s: string): string {
  return s.replace(/\D/g, "");
}

/**
 * Longest prefix of `raw` made of space separated tokens holding at most
 * `maxDigits` digits. Returns its length, or 0 when even the first token is too long.
 */
export function fitDigits(raw: string, maxDigits: number): number {
  let used = 0;
  let end = 0;
  let pos = 0;
  for (const token of raw.split(" ")) {
    const count = digitsOf(token).length;
    if (used + count > maxDigits) break;
    used += count;
    end = pos + token.length;
    pos += token.length + 1;
  }
  return end;
}
