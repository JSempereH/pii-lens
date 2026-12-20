import type { PlacedWord } from "./types";

export type Box = readonly [number, number, number, number];

/**
 * Padding around each word box, as a share of the word's height. OCR boxes hug the ink, and on
 * a skewed or blurred page the edge of a letter falls outside them. Measured on synthetic scans
 * (eval/ocr/README.md): no padding left one letter in six at an edge, 0.2 closed almost all of
 * it, and more than 0.2 bought nothing.
 */
export const PAD_RATIO = 0.2;
const MIN_PAD = 2;

/** The boxes to black out for the given text ranges: every word a range touches, padded. */
export function boxesForRanges(
  words: readonly PlacedWord[],
  ranges: readonly { readonly start: number; readonly end: number }[],
  padRatio = PAD_RATIO,
): Box[] {
  const out: Box[] = [];
  for (const word of words) {
    if (!ranges.some((r) => word.end > r.start && word.start < r.end)) continue;
    const [x0, y0, x1, y1] = word.box;
    const pad = Math.max(MIN_PAD, padRatio * (y1 - y0));
    out.push([x0 - pad, y0 - pad, x1 + pad, y1 + pad]);
  }
  return out;
}
