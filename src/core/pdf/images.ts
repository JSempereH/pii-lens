import type { OcrWord } from "../ocr/types";
import { toCanvasRect, type Rect } from "./geometry";
import type { Area, DrawnPage } from "./glyphs";

/**
 * Decides whether the pictures of a page that also has text need OCR.
 *
 * A page counts as "with text" as soon as it has one character, so a scanned letter with a line of
 * digital text on it (a registry stamp, an electronic signature, a page number) used to be taken
 * for a text page, and nothing in the scan was analysed or covered.
 */

/** Pictures that together take less of the page than this are logos and icons. */
export const MIN_PICTURE_SHARE = 0.04;
/**
 * Above this share of the pictures covered by text of the text layer, the text layer already
 * describes them: a scan that went through OCR before, or a letterhead image behind the text.
 */
export const MAX_KNOWN_TEXT_SHARE = 0.05;

const size = (a: Area): number => Math.max(0, a.x1 - a.x0) * Math.max(0, a.y1 - a.y0);

function clip(a: Area, view: readonly number[]): Area {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = view;
  return {
    x0: Math.max(a.x0, x0),
    y0: Math.max(a.y0, y0),
    x1: Math.min(a.x1, x1),
    y1: Math.min(a.y1, y1),
  };
}

const holds = (a: Area, x: number, y: number): boolean =>
  x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1;

/** The area of a page to read with OCR, or null when its pictures do not need it. */
export function pictureArea(page: number, drawn: DrawnPage, view: readonly number[]): Rect | null {
  const images = drawn.images.map((a) => clip(a, view)).filter((a) => size(a) > 0);
  const box: Area = {
    x0: Math.min(...images.map((a) => a.x0)),
    y0: Math.min(...images.map((a) => a.y0)),
    x1: Math.max(...images.map((a) => a.x1)),
    y1: Math.max(...images.map((a) => a.y1)),
  };
  const [vx0 = 0, vy0 = 0, vx1 = 0, vy1 = 0] = view;
  const pageSize = (vx1 - vx0) * (vy1 - vy0);
  // A scan can be drawn as many strips, so their sizes are added up. Pictures drawn on top of each
  // other are counted twice, so the box around all of them is an upper bound.
  const total = Math.min(
    size(box),
    images.reduce((n, a) => n + size(a), 0),
  );
  if (images.length === 0 || !(pageSize > 0) || total < MIN_PICTURE_SHARE * pageSize) return null;
  let text = 0;
  for (const u of drawn.units) {
    if (!images.some((a) => holds(a, (u.x0 + u.x1) / 2, (u.y0 + u.y1) / 2))) continue;
    // About two widths tall: enough to tell a page of text from a stamp.
    text += 2 * ((u.x1 - u.x0) ** 2 + (u.y1 - u.y0) ** 2);
  }
  return text > MAX_KNOWN_TEXT_SHARE * total ? null : { page, ...box };
}

/** The OCR words that lie inside one of the pictures. */
export function wordsInside(
  words: readonly OcrWord[],
  transform: readonly number[],
  images: readonly Area[],
): OcrWord[] {
  const boxes = images.map((a) => toCanvasRect({ page: 0, ...a }, transform));
  return words.filter((w) => {
    const x = (w.box[0] + w.box[2]) / 2;
    const y = (w.box[1] + w.box[3]) / 2;
    return boxes.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  });
}
