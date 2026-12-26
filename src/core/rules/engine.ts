import type { Detector, DetectOptions } from "../detector";
import { mergeSpans } from "../merge";
import type { Span } from "../types";
import { RULES_VERSION } from "../version";
import { RULES } from "./all";
import { applyContext, hasContext } from "./context";
import type { Rule } from "./types";

/**
 * Typographic hyphens and spaces read as the plain ones the rules are written with. Word
 * processors put them inside values on purpose, so that a phone number or an IBAN does not break at
 * the end of a line ("612\u2011345\u2011678"). One character for one, so every offset stays valid.
 */
export function plainSeparators(text: string): string {
  return text
    .replace(/[\u00AD\u2010-\u2015\u2212\uFE63\uFF0D]/g, "-")
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ");
}

/** Run every rule and return the raw, possibly overlapping, spans. */
export function findRuleSpans(source: string, rules: readonly Rule[] = RULES): Span[] {
  const text = plainSeparators(source);
  const spans: Span[] = [];
  for (const rule of rules) {
    // Fresh regex per run: global regexes keep `lastIndex` state.
    const re = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of text.matchAll(re)) {
      const hit = rule.refine(match);
      if (!hit || hit.length <= 0) continue;
      const start = match.index + hit.offset;
      const end = start + hit.length;
      let score = hit.score;
      if (rule.context) {
        const adjusted = applyContext(
          score,
          hasContext(text, start, end, rule.context),
          rule.context,
          rule.requireContext === true,
        );
        if (adjusted === null) continue;
        score = adjusted;
      }
      spans.push({
        start,
        end,
        type: rule.type,
        detector: "rules",
        score,
        status: "pending",
        ruleId: rule.id,
      });
    }
  }
  return spans;
}

/** Deterministic, validator-backed detection layer. Runs synchronously and offline. */
export class RulesDetector implements Detector {
  readonly id = "rules";
  readonly kind = "rules" as const;
  readonly version = RULES_VERSION;

  constructor(private readonly rules: readonly Rule[] = RULES) {}

  detect(text: string, options?: DetectOptions): Promise<readonly Span[]> {
    if (options?.signal?.aborted) {
      return Promise.reject(new DOMException("Detection aborted", "AbortError"));
    }
    return Promise.resolve(mergeSpans(findRuleSpans(text, this.rules)));
  }
}
