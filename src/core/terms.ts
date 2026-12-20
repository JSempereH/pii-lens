import type { Detector } from "./detector";
import { valueKey } from "./mask/operators";
import type { DetectorKind, EntityType, Span } from "./types";

export interface Term {
  readonly text: string;
  readonly type: EntityType;
}

const MIN_LENGTH = 2;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Parses one term per line. Blank lines and duplicates are dropped. */
export function parseTerms(input: string, type: EntityType): Term[] {
  const seen = new Set<string>();
  const out: Term[] = [];
  for (const line of input.split(/\r?\n/)) {
    const text = line.trim();
    const key = valueKey(type, text);
    if (text.length < MIN_LENGTH || seen.has(key)) continue;
    seen.add(key);
    out.push({ text, type });
  }
  return out;
}

/**
 * Finds every occurrence of user supplied terms, case insensitively and only as
 * whole words. Used for the user list ("user") and for values the user marks
 * from a selection ("manual"). Both outrank the rules and the model in the merge.
 */
export class TermsDetector implements Detector {
  readonly id: string;
  readonly version = "1";

  constructor(
    readonly kind: Extract<DetectorKind, "user" | "manual">,
    private readonly terms: readonly Term[],
  ) {
    this.id = `terms.${kind}`;
  }

  detect(text: string): Promise<readonly Span[]> {
    const spans: Span[] = [];
    for (const term of this.terms) {
      if (term.text.length < MIN_LENGTH) continue;
      const re = new RegExp(
        String.raw`(?<![\p{L}\p{N}_])${escape(term.text)}(?![\p{L}\p{N}_])`,
        "giu",
      );
      for (const m of text.matchAll(re)) {
        spans.push({
          start: m.index,
          end: m.index + m[0].length,
          type: term.type,
          detector: this.kind,
          score: 1,
          status: this.kind === "manual" ? "manual" : "pending",
        });
      }
    }
    return Promise.resolve(spans);
  }
}
