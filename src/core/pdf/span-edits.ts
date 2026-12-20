import { mergeSpans } from "../merge";
import type { EntityType, Span } from "../types";

/**
 * Changes the user makes by hand on the boxes of a document. They are stored as what happened
 * ("this range was moved to that range"), not as a copy of the spans, so they still apply when
 * the language model finishes later and the detected spans change.
 *
 * Every edit names the range of the finding as the user saw it. It affects every span that
 * overlaps that range, which also holds for a finding that came from merging several detections.
 */
export type SpanEdit =
  /** Do not mask this. The finding stays in the list, so it can be restored. */
  | { readonly kind: "reject"; readonly start: number; readonly end: number }
  /** Mask `to` instead of `from`, as `type`. */
  | {
      readonly kind: "set";
      readonly start: number;
      readonly end: number;
      readonly to: { readonly start: number; readonly end: number };
      readonly type: EntityType;
    }
  /** Mask a range the detectors missed. */
  | {
      readonly kind: "add";
      readonly start: number;
      readonly end: number;
      readonly type: EntityType;
    };

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean =>
  a.start < b.end && b.start < a.end;

/** Applies the edits in order and merges the result, like the detectors' own output. */
export function applySpanEdits(spans: readonly Span[], edits: readonly SpanEdit[]): Span[] {
  if (edits.length === 0) return [...spans];
  let list: Span[] = [...spans];
  for (const edit of edits) {
    if (edit.kind === "reject") {
      list = list.map((s) => (overlaps(s, edit) ? { ...s, status: "rejected" } : s));
    } else if (edit.kind === "add") {
      list.push({
        start: edit.start,
        end: edit.end,
        type: edit.type,
        detector: "manual",
        score: 1,
        status: "manual",
      });
    } else {
      const before = list.filter((s) => overlaps(s, edit));
      // The strongest of the replaced findings is the one reported as "what was detected".
      const origin = [...before].sort((a, b) => b.score - a.score)[0];
      list = list.filter((s) => !overlaps(s, edit));
      list.push({
        start: edit.to.start,
        end: edit.to.end,
        type: edit.type,
        detector: "manual",
        score: 1,
        status: "manual",
        ...(origin
          ? {
              adjustedFrom: {
                detector: origin.adjustedFrom?.detector ?? origin.detector,
                ...((origin.adjustedFrom?.ruleId ?? origin.ruleId) !== undefined
                  ? { ruleId: origin.adjustedFrom?.ruleId ?? origin.ruleId }
                  : {}),
                score: origin.adjustedFrom?.score ?? origin.score,
              },
            }
          : {}),
      });
    }
  }
  // Rejected findings are kept out of the merge: they would otherwise swallow a neighbour.
  const live = list.filter((s) => s.status !== "rejected");
  const rejected = list.filter((s) => s.status === "rejected");
  return [...mergeSpans(live), ...rejected].sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The edits that concern a finding, so "reset" can remove them. */
export function editsTouching(
  edits: readonly SpanEdit[],
  range: { start: number; end: number },
): SpanEdit[] {
  return edits.filter((e) => overlaps(e, range) || (e.kind === "set" && overlaps(e.to, range)));
}
