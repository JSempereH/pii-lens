import type { EntityType, Span } from "../types";
import { aepd, isIdentityDocument } from "./aepd";
import { makeSubstitute } from "./substitute";

export type MaskStrategy =
  | { readonly kind: "redact" }
  | { readonly kind: "tag" }
  | { readonly kind: "substitute" }
  /** Four digits of an identity document stay, as the Spanish authority recommends. See aepd.ts. */
  | { readonly kind: "aepd" }
  | { readonly kind: "asterisk"; readonly keepLast: number; readonly char: "*" | "X" };

export type MaskStrategyKind = MaskStrategy["kind"];

export type MaskConfig = Readonly<Record<EntityType, MaskStrategy>>;

/**
 * A fixed width bar: the output does not reveal the length of what it hides.
 * (Asterisks do preserve length and layout, which is why they are opt-in.)
 */
export const REDACT_BAR = "█".repeat(8);

export interface MaskSegment {
  readonly kind: "text" | "masked";
  readonly original: string;
  readonly output: string;
  readonly type?: EntityType;
}

export interface MaskResult {
  readonly output: string;
  readonly segments: readonly MaskSegment[];
}

/** Types whose values are compared ignoring spacing and punctuation. */
const COMPACT_TYPES: ReadonlySet<EntityType> = new Set<EntityType>([
  "IBAN",
  "PHONE",
  "CREDIT_CARD",
  "ID_NUMBER",
]);

/** Key used to decide that two occurrences are the same value. */
export function valueKey(type: EntityType, value: string): string {
  const folded = value.normalize("NFKC").toLowerCase();
  return COMPACT_TYPES.has(type)
    ? folded.replace(/[^\p{L}\p{N}]/gu, "")
    : folded.replace(/\s+/g, " ").trim();
}

/**
 * Replace letters and digits with `char`, keep spaces and punctuation, and keep
 * the last `keepLast` letters or digits. `keepLast` is capped at half the
 * characters so short values are never revealed almost entirely.
 */
export function asterisk(value: string, keepLast: number, char: "*" | "X"): string {
  const chars = Array.from(value);
  const maskable = chars.filter((c) => /[\p{L}\p{N}]/u.test(c)).length;
  const keep = Math.max(0, Math.min(Math.floor(keepLast), Math.floor(maskable / 2)));
  let seen = 0;
  const out: string[] = [];
  for (let i = chars.length - 1; i >= 0; i--) {
    const c = chars[i] ?? "";
    if (/[\p{L}\p{N}]/u.test(c)) {
      seen++;
      out.push(seen <= keep ? c : char);
    } else {
      out.push(c);
    }
  }
  return out.reverse().join("");
}

export interface MaskOptions {
  /** Seed for substitutes. Same seed, same fake values. */
  readonly seed?: string;
}

/** Mask every span that is not rejected. Spans must not overlap (see mergeSpans). */
export function applyMask(
  text: string,
  spans: readonly Span[],
  config: MaskConfig,
  options: MaskOptions = {},
): MaskResult {
  const seed = options.seed ?? "pii-lens";
  const substitutes = new Map<string, string>();
  const taken = new Set<string>();
  const substituteFor = (type: EntityType, value: string): string | null => {
    const key = `${type}\u0000${valueKey(type, value)}`;
    const known = substitutes.get(key);
    if (known !== undefined) return known;
    for (let attempt = 0; attempt < 20; attempt++) {
      const fake = makeSubstitute(type, value, seed, attempt);
      if (fake === null) return null;
      const unique = `${type}\u0000${fake.toLowerCase()}`;
      // Never reuse a fake for a different value, and never output the original.
      if (!taken.has(unique) && valueKey(type, fake) !== valueKey(type, value)) {
        taken.add(unique);
        substitutes.set(key, fake);
        return fake;
      }
    }
    return null;
  };

  const ordered = spans
    .filter((s) => s.status !== "rejected")
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const tagNumbers = new Map<string, number>();
  const tagCounters = new Map<EntityType, number>();
  const tagFor = (type: EntityType, value: string): string => {
    const key = `${type}\u0000${valueKey(type, value)}`;
    let n = tagNumbers.get(key);
    if (n === undefined) {
      n = (tagCounters.get(type) ?? 0) + 1;
      tagCounters.set(type, n);
      tagNumbers.set(key, n);
    }
    return `[${type}_${String(n)}]`;
  };

  const segments: MaskSegment[] = [];
  let cursor = 0;
  for (const span of ordered) {
    if (span.start < cursor) continue; // defensive: overlapping input is skipped
    if (span.start > cursor) {
      const plain = text.slice(cursor, span.start);
      segments.push({ kind: "text", original: plain, output: plain });
    }
    const original = text.slice(span.start, span.end);
    const strategy = config[span.type];
    let output: string;
    switch (strategy.kind) {
      case "redact":
        output = REDACT_BAR;
        break;
      case "tag":
        output = tagFor(span.type, original);
        break;
      case "aepd":
        output =
          span.type === "ID_NUMBER" && isIdentityDocument(original) ? aepd(original) : REDACT_BAR;
        break;
      case "asterisk":
        output = asterisk(original, strategy.keepLast, strategy.char);
        break;
      case "substitute":
        output = substituteFor(span.type, original) ?? tagFor(span.type, original);
        break;
    }
    segments.push({ kind: "masked", original, output, type: span.type });
    cursor = span.end;
  }
  if (cursor < text.length) {
    const rest = text.slice(cursor);
    segments.push({ kind: "text", original: rest, output: rest });
  }
  return { output: segments.map((s) => s.output).join(""), segments };
}
