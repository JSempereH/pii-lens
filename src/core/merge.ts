import type { DetectorKind, EntityType, Span } from "./types";

/**
 * Merge policy for overlapping spans (documented in docs/decisions/0004-merge-policy.md).
 *
 * 1. Spans that overlap, directly or through a chain of overlaps, form a cluster.
 * 2. The cluster is replaced by ONE span covering the union of its range, so no
 *    character that any layer flagged is left uncovered (recall first).
 * 3. The union takes its type, detector, score and rule from the cluster winner.
 *    Only spans from the highest layer present compete (manual, user, rules,
 *    model). Among those, a span that contains every other span in the cluster
 *    is preferred, because containment means it is the more complete reading
 *    (an IBAN with a typo still beats the phone-like digits inside it). Then:
 *    higher score, longer span, type precedence, earlier start.
 * 4. Spans that merely touch (end equals the next start) are kept separate.
 */
export const LAYER_PRIORITY: Readonly<Record<DetectorKind, number>> = {
  manual: 3,
  user: 2,
  rules: 1,
  model: 0,
};

/** Tie-break when layer, score and length are equal. Structured identifiers first. */
export const TYPE_PRECEDENCE: readonly EntityType[] = [
  "IBAN",
  "CREDIT_CARD",
  "ID_NUMBER",
  "EMAIL",
  "URL",
  "IP",
  "PHONE",
  "DATE",
  "ADDRESS",
  "PERSON",
  "ORG",
  "CUSTOM",
];

function compare(a: Span, b: Span): number {
  return (
    LAYER_PRIORITY[b.detector] - LAYER_PRIORITY[a.detector] ||
    b.score - a.score ||
    b.end - b.start - (a.end - a.start) ||
    TYPE_PRECEDENCE.indexOf(a.type) - TYPE_PRECEDENCE.indexOf(b.type) ||
    a.start - b.start
  );
}

export function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = spans
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const out: Span[] = [];
  let cluster: Span[] = [];
  let clusterEnd = -1;

  const flush = (): void => {
    const topLayer = Math.max(...cluster.map((s) => LAYER_PRIORITY[s.detector]));
    const top = cluster.filter((s) => LAYER_PRIORITY[s.detector] === topLayer);
    const containers = top.filter((c) =>
      cluster.every((o) => o.start >= c.start && o.end <= c.end),
    );
    const winner = [...(containers.length > 0 ? containers : top)].sort(compare)[0];
    if (!winner) return;
    const start = Math.min(...cluster.map((s) => s.start));
    const end = Math.max(...cluster.map((s) => s.end));
    out.push({ ...winner, start, end });
  };

  for (const span of sorted) {
    if (cluster.length > 0 && span.start >= clusterEnd) {
      flush();
      cluster = [];
    }
    cluster.push(span);
    clusterEnd = cluster.length === 1 ? span.end : Math.max(clusterEnd, span.end);
  }
  flush();
  return out;
}
