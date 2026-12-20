import { boxesForRanges } from "../ocr/boxes";
import {
  cumulativeFractions,
  expandToWord,
  rectsForRanges,
  type OcrPageRef,
  type Rect,
  type TextRun,
} from "./geometry";

/**
 * The two directions of the PDF review view, kept free of any DOM so they are unit tested:
 * from a text range to the boxes that hide it (what the export draws), and from a box the
 * user drew, moved or resized back to the text under it.
 */

export interface Range {
  readonly start: number;
  readonly end: number;
}

/** Boxes of the OCR pages for the given ranges, in PDF user space (points, y up). */
export function ocrRects(pages: readonly OcrPageRef[], ranges: readonly Range[]): Rect[] {
  return pages.flatMap((p) =>
    boxesForRanges(p.words, ranges).map(([x0, y0, x1, y1]) => ({
      page: p.page,
      x0: x0 / p.scale,
      y0: p.height - y1 / p.scale,
      x1: x1 / p.scale,
      y1: p.height - y0 / p.scale,
    })),
  );
}

export interface Layout {
  readonly runs: readonly TextRun[];
  readonly ocrPages: readonly OcrPageRef[];
}

/** Exactly the boxes the export draws for one range. */
export function boxesForRange(layout: Layout, range: Range): Rect[] {
  return [...rectsForRanges(layout.runs, [range]), ...ocrRects(layout.ocrPages, [range])];
}

/**
 * Joins boxes that sit on one line and touch (a name split in two PDF items is one box for the
 * person looking at it). Boxes on different lines stay apart.
 */
export function mergeLineBoxes(rects: readonly Rect[]): Rect[] {
  const out: Rect[] = [];
  const sorted = [...rects].sort((a, b) => a.page - b.page || b.y1 - a.y1 || a.x0 - b.x0);
  for (const r of sorted) {
    const prev = out[out.length - 1];
    if (prev?.page === r.page) {
      const overlapY = Math.min(prev.y1, r.y1) - Math.max(prev.y0, r.y0);
      const minH = Math.min(prev.y1 - prev.y0, r.y1 - r.y0);
      const gap = r.x0 - prev.x1;
      if (overlapY > 0.6 * minH && gap <= 3) {
        out[out.length - 1] = {
          page: r.page,
          x0: Math.min(prev.x0, r.x0),
          y0: Math.min(prev.y0, r.y0),
          x1: Math.max(prev.x1, r.x1),
          y1: Math.max(prev.y1, r.y1),
        };
        continue;
      }
    }
    out.push(r);
  }
  return out;
}

const inside = (r: Rect, x: number, y: number): boolean =>
  x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;

/** Where, above the baseline, a character is tested: about the middle of a lowercase letter. */
const CENTER_UP = 0.35;

/**
 * The text that a box hides, as one range of the document text, or null when there is none.
 *
 * A character counts as covered when its centre lies inside the box. The result is widened to
 * whole words inside each text item, because that is what the export does as well (see
 * `rectsForRanges`), so what is reported is what is really blacked out.
 *
 * `inset` is for boxes that were drawn from a finding: those carry one character of padding on
 * each side, which is taken off again so that dragging an edge to a letter selects that letter
 * and not its neighbour. A box drawn from scratch has no padding to take off.
 */
export function rangeUnderRect(layout: Layout, rect: Rect, inset = false): Range | null {
  let start = Infinity;
  let end = -Infinity;
  const take = (a: number, b: number): void => {
    start = Math.min(start, a);
    end = Math.max(end, b);
  };

  for (const run of layout.runs) {
    if (run.page !== rect.page || run.str.length === 0) continue;
    const frac = run.fractions ?? cumulativeFractions(run.str);
    const pad = inset ? Math.max(run.width / run.str.length, 2) : 0;
    const horizontal = Math.abs(run.dx) >= Math.abs(run.dy);
    const box: Rect = horizontal
      ? { ...rect, x0: rect.x0 + pad, x1: rect.x1 - pad }
      : { ...rect, y0: rect.y0 + pad, y1: rect.y1 - pad };
    if (box.x1 <= box.x0 || box.y1 <= box.y0) continue;
    const up = CENTER_UP * run.height;
    let first = -1;
    let last = -1;
    for (let i = 0; i < run.str.length; i++) {
      if (/\s/.test(run.str[i] ?? "")) continue;
      const t = (((frac[i] ?? 0) + (frac[i + 1] ?? 1)) / 2) * run.width;
      const x = run.x + t * run.dx - up * run.dy;
      const y = run.y + t * run.dy + up * run.dx;
      if (!inside(box, x, y)) continue;
      if (first < 0) first = i;
      last = i;
    }
    if (first < 0) continue;
    const [from, to] = expandToWord(run.str, first, last + 1);
    take(run.start + from, run.start + to);
  }

  for (const p of layout.ocrPages) {
    if (p.page !== rect.page) continue;
    for (const w of p.words) {
      const [x0, y0, x1, y1] = w.box;
      const cx = (x0 + x1) / 2 / p.scale;
      const cy = p.height - (y0 + y1) / 2 / p.scale;
      if (inside(rect, cx, cy)) take(w.start, w.end);
    }
  }

  return start === Infinity ? null : { start, end };
}

/** The union of ranges as one range (the text between them goes along, as in a selection). */
export function unionRange(ranges: readonly (Range | null)[]): Range | null {
  const real = ranges.filter((r): r is Range => r !== null);
  if (real.length === 0) return null;
  return {
    start: Math.min(...real.map((r) => r.start)),
    end: Math.max(...real.map((r) => r.end)),
  };
}

/** Rectangle between two points of one page, whatever the drag direction. */
export function rectFromPoints(
  page: number,
  a: { x: number; y: number },
  b: { x: number; y: number },
): Rect {
  return {
    page,
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  };
}

/** Inverse of `toCanvasRect`: a box in canvas pixels back to PDF user space. */
export function fromCanvasRect(
  page: number,
  box: { x: number; y: number; w: number; h: number },
  m: readonly number[],
): Rect {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const det = a * d - b * c || 1;
  const toPdf = (px: number, py: number): { x: number; y: number } => ({
    x: (d * (px - e) - c * (py - f)) / det,
    y: (-b * (px - e) + a * (py - f)) / det,
  });
  const p = [
    toPdf(box.x, box.y),
    toPdf(box.x + box.w, box.y),
    toPdf(box.x + box.w, box.y + box.h),
    toPdf(box.x, box.y + box.h),
  ];
  return {
    page,
    x0: Math.min(...p.map((q) => q.x)),
    y0: Math.min(...p.map((q) => q.y)),
    x1: Math.max(...p.map((q) => q.x)),
    y1: Math.max(...p.map((q) => q.y)),
  };
}
