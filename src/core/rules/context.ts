import type { ContextSpec } from "./types";

/** Lowercase and strip accents, so "Teléfono" and "telefono" are the same word. */
export function fold(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

const DEFAULT_BEFORE = 30;
const DEFAULT_AFTER = 0;
export const DEFAULT_BOOST = 0.15;
/** A context boost never makes a pattern-only hit look as certain as a checksum. */
export const MAX_CONTEXT_SCORE = 0.99;

const compiled = new WeakMap<ContextSpec, RegExp>();

function matcher(spec: ContextSpec): RegExp {
  let re = compiled.get(spec);
  if (!re) {
    const words = spec.words.map((w) => fold(w).replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`));
    re = new RegExp(String.raw`(?<![a-z0-9])(?:${words.join("|")})(?![a-z0-9])`, "u");
    compiled.set(spec, re);
  }
  return re;
}

/** True when a context word appears around [start, end) of `text`. */
export function hasContext(text: string, start: number, end: number, spec: ContextSpec): boolean {
  const from = Math.max(0, start - (spec.before ?? DEFAULT_BEFORE));
  const to = Math.min(text.length, end + (spec.after ?? DEFAULT_AFTER));
  const window = fold(text.slice(from, start) + " " + text.slice(end, to));
  return matcher(spec).test(window);
}

/** The score after the context decision, or null when the context was required and missing. */
export function applyContext(
  score: number,
  present: boolean,
  spec: ContextSpec,
  required: boolean,
): number | null {
  if (!present) return required ? null : score;
  if (score >= 1) return score;
  return Math.min(MAX_CONTEXT_SCORE, score + (spec.boost ?? DEFAULT_BOOST));
}
