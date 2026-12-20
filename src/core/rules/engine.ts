import type { Detector, DetectOptions } from "../detector";
import { mergeSpans } from "../merge";
import type { Span } from "../types";
import { RULES_VERSION } from "../version";
import { RULES } from "./all";
import { applyContext, hasContext } from "./context";
import type { Rule } from "./types";

/** Run every rule and return the raw, possibly overlapping, spans. */
export function findRuleSpans(text: string, rules: readonly Rule[] = RULES): Span[] {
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
