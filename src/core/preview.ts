import type { MaskSegment } from "./mask/operators";
import type { Span } from "./types";

/** How many characters the two live panels draw at first, and how many each "show more" adds. */
export const PREVIEW_STEP = 30_000;

export interface PreviewWindow {
  readonly text: string;
  readonly spans: readonly Span[];
  readonly segments: readonly MaskSegment[];
  /** Characters of the original that are drawn, and the total. */
  readonly shown: number;
  readonly total: number;
}

/**
 * The first part of the document, for drawing. Browsers spend most of their time laying out
 * the thousands of highlighted elements of a very long text, so the live panels show a prefix.
 * The cut never falls inside a finding, so the original and the masked panel always end at the
 * same place. Only the drawing is limited: the analysis, the copy and the downloads cover all
 * of the text.
 */
export function previewWindow(
  text: string,
  spans: readonly Span[],
  segments: readonly MaskSegment[],
  limit: number,
): PreviewWindow {
  const total = text.length;
  if (total <= limit) return { text, spans, segments, shown: total, total };

  let cut = limit;
  for (const s of spans) {
    if (s.start < cut && s.end > cut) cut = s.end;
    if (s.start >= cut) break;
  }

  const keptSegments: MaskSegment[] = [];
  let at = 0;
  for (const seg of segments) {
    if (at >= cut) break;
    const end = at + seg.original.length;
    if (end <= cut) {
      keptSegments.push(seg);
    } else {
      // Only plain text can straddle the cut, because the cut sits on a finding boundary.
      const keep = cut - at;
      keptSegments.push({
        ...seg,
        original: seg.original.slice(0, keep),
        output: seg.output.slice(0, keep),
      });
    }
    at = end;
  }

  return {
    text: text.slice(0, cut),
    spans: spans.filter((s) => s.start < cut),
    segments: keptSegments,
    shown: cut,
    total,
  };
}
