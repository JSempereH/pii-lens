import type { PdfLayout } from "./documents";
import { reviewKey } from "./review";
import type { EntityType, Span } from "./types";

/**
 * The findings as a person decides on them: one candidate per value, however many times it is
 * mentioned. "Madrid" twelve times is one decision, not twelve.
 */

/**
 * - pending: nobody has looked at it. It is masked, because a miss is worse than a false alarm.
 * - masked: a person confirmed it, or added it by hand.
 * - visible: a person decided it stays readable.
 */
export type CandidateStatus = "pending" | "masked" | "visible";

export interface Candidate {
  readonly key: string;
  readonly type: EntityType;
  /** The value as it is written the first time. */
  readonly value: string;
  /** Every mention, in document order. */
  readonly mentions: readonly Span[];
  /** Mentions that stay readable although the value is masked elsewhere (boxes removed by hand). */
  readonly exposed: number;
  /** Pages with a mention (1-based), for documents that have pages. */
  readonly pages: readonly number[];
  /** Confidence of the most certain mention. */
  readonly score: number;
  readonly status: CandidateStatus;
}

export interface CandidateMetrics {
  /** Different values. */
  readonly terms: number;
  readonly mentions: number;
  readonly pending: number;
  readonly masked: number;
  readonly visible: number;
  /** Values of each type, types without any left out. */
  readonly byType: readonly (readonly [EntityType, number])[];
}

/** Text range of each page of a PDF, in page order. */
function pageRanges(layout: PdfLayout): { page: number; start: number; end: number }[] {
  const ranges = new Map<number, { start: number; end: number }>();
  const add = (page: number, start: number, end: number): void => {
    const r = ranges.get(page);
    if (!r) ranges.set(page, { start, end });
    else {
      r.start = Math.min(r.start, start);
      r.end = Math.max(r.end, end);
    }
  };
  for (const r of layout.runs) add(r.page, r.start, r.end);
  for (const p of layout.ocrPages) for (const w of p.words) add(p.page, w.start, w.end);
  return [...ranges]
    .map(([page, r]) => ({ page: page + 1, ...r }))
    .sort((a, b) => a.start - b.start);
}

export function buildCandidates(
  text: string,
  spans: readonly Span[],
  confirmed: ReadonlySet<string>,
  layout?: PdfLayout,
): Candidate[] {
  const groups = new Map<string, Span[]>();
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const key = reviewKey(text, span);
    const group = groups.get(key);
    if (group) group.push(span);
    else groups.set(key, [span]);
  }
  const pages = layout ? pageRanges(layout) : [];
  // Mentions come in document order, so a page is looked up from where the last one was found.
  const pagesOf = (mentions: readonly Span[]): number[] => {
    const out = new Set<number>();
    let i = 0;
    for (const s of mentions) {
      while (i < pages.length && (pages[i]?.end ?? 0) <= s.start) i++;
      for (let k = i; k < pages.length && (pages[k]?.start ?? Infinity) < s.end; k++)
        out.add(pages[k]?.page ?? 0);
    }
    return [...out];
  };
  return [...groups].flatMap(([key, mentions]) => {
    const [first] = mentions;
    if (!first) return [];
    const exposed = mentions.filter((s) => s.status === "rejected").length;
    const byHand = mentions.some((s) => s.detector === "manual" || s.detector === "user");
    const status: CandidateStatus =
      exposed === mentions.length ? "visible" : confirmed.has(key) || byHand ? "masked" : "pending";
    return [
      {
        key,
        type: first.type,
        value: text.slice(first.start, first.end).replace(/\s+/g, " "),
        mentions,
        exposed: status === "visible" ? 0 : exposed,
        pages: pagesOf(mentions),
        score: Math.max(...mentions.map((s) => s.score)),
        status,
      },
    ];
  });
}

export function measureCandidates(candidates: readonly Candidate[]): CandidateMetrics {
  const count = (status: CandidateStatus): number =>
    candidates.filter((c) => c.status === status).length;
  const byType = new Map<EntityType, number>();
  for (const c of candidates) byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
  return {
    terms: candidates.length,
    mentions: candidates.reduce((n, c) => n + c.mentions.length, 0),
    pending: count("pending"),
    masked: count("masked"),
    visible: count("visible"),
    byType: [...byType].sort((a, b) => b[1] - a[1]),
  };
}
