import { buildOcrText } from "../ocr/text";
import type { FontMetrics } from "./metrics";
import type { OcrWord, PlacedWord } from "../ocr/types";
import {
  type Family,
  familyOf,
  glyphWidth,
  learnWidths,
  priorWidth,
  type FontSample,
} from "./widths";

export { glyphWidth };
/**
 * Maps text offsets back to page rectangles. All coordinates are PDF user space
 * (points, origin at the bottom left). Everything here is pure, so it is tested
 * without a PDF library.
 */
export interface RawItem {
  readonly str: string;
  /** PDF text matrix [a, b, c, d, e, f]. (e, f) is the start of the baseline. */
  readonly transform: readonly number[];
  /** Advance width of the whole string, in user space units along the baseline. */
  readonly width: number;
  readonly height: number;
  readonly hasEOL: boolean;
  /** pdf.js font reference. Items of one font share glyph widths. */
  readonly fontName?: string;
  /** CSS family pdf.js picked for the font (it ends in serif, sans-serif or monospace). */
  readonly fontFamily?: string;
  /**
   * Text of a form field or annotation. Where its characters are drawn inside the area is not
   * known, so a finding in it covers the whole area: `transform` places the bottom left corner,
   * `width` and `height` are the size of the area.
   */
  readonly whole?: true;
}

export interface TextRun {
  readonly page: number;
  /** Offsets of this run in the document text. */
  readonly start: number;
  readonly end: number;
  readonly str: string;
  readonly x: number;
  readonly y: number;
  /** Unit vector along the baseline. */
  readonly dx: number;
  readonly dy: number;
  readonly width: number;
  readonly height: number;
  /**
   * Where each UTF-16 index of `str` starts along the run, as a fraction of its width, plus the
   * end (so `str.length + 1` values). Learned from the document's own fonts, see `learnWidths`.
   */
  readonly fractions?: readonly number[];
  /** A form field or annotation: (x, y) is the bottom left corner of an upright area. */
  readonly whole?: true;
}

export interface Rect {
  readonly page: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface PageText {
  readonly text: string;
  readonly runs: readonly TextRun[];
  /** Pages whose text came from OCR, with their words placed in the document text. */
  readonly ocrPages: readonly OcrPageRef[];
}

/** A page read by OCR: the words (offsets in the document text) and how to get back to PDF units. */
export interface OcrPageRef {
  readonly page: number;
  readonly words: readonly PlacedWord[];
  /** Pixels per PDF point of the image that was read. */
  readonly scale: number;
  /** Page height in PDF points. */
  readonly height: number;
}

export interface OcrInput {
  readonly words: readonly OcrWord[];
  readonly scale: number;
  readonly height: number;
}

const PAGE_SEPARATOR = "\n\n";

/** A string pdf.js read as letter-spaced ("H o t l i n e"). */
const spaced = (s: string): boolean => /^\S(?: {1,2}\S)+$/.test(s);

/**
 * Builds the text of a document from pdf.js text items. Items are joined with
 * a newline when pdf.js reports an end of line or the baseline moves, with a
 * space when there is a visible gap, and directly otherwise.
 */
export function buildDocumentText(
  pages: readonly (readonly RawItem[])[],
  ocr: ReadonlyMap<number, OcrInput> = new Map(),
  metrics: FontMetrics = new Map(),
): PageText {
  const ocrPages: OcrPageRef[] = [];
  const runs: TextRun[] = [];
  const fonts: string[] = [];
  const families = new Map<string, Family>();
  let text = "";
  pages.forEach((items, page) => {
    if (page > 0) text += PAGE_SEPARATOR;
    const read = ocr.get(page);
    if (read) {
      const built = buildOcrText(read.words, text.length);
      text += built.text;
      ocrPages.push({ page, words: built.words, scale: read.scale, height: read.height });
      return;
    }
    let prev: TextRun | null = null;
    let prevEol = false;
    for (const item of items) {
      if (item.str === "") {
        if (item.hasEOL) prevEol = true;
        continue;
      }
      const [a = 1, b = 0, , , e = 0, f = 0] = item.transform;
      const size = Math.hypot(a, b) || item.height || 10;
      const height = item.height > 0 ? item.height : size;
      const run: Omit<TextRun, "start" | "end"> = {
        page,
        str: item.str,
        x: e,
        y: f,
        dx: a / size,
        dy: b / size,
        width: item.width,
        height,
        ...(item.whole ? { whole: true as const, dx: 1, dy: 0 } : {}),
      };
      if (item.whole) {
        // Fields and annotations are separate from the page text around them (a blank line, so
        // that no rule reads two of them as one value).
        if (prev) text += "\n\n";
      } else if (prev?.whole) {
        text += "\n\n";
      } else if (prev) {
        const along = (run.x - prev.x) * prev.dx + (run.y - prev.y) * prev.dy;
        const across = -(run.x - prev.x) * prev.dy + (run.y - prev.y) * prev.dx;
        if (prevEol || Math.abs(across) > 0.5 * prev.height) text += "\n";
        else if (along - prev.width > 0.2 * prev.height) text += spaced(prev.str) ? "  " : " ";
      }
      // A gap item after a letter-spaced word ("P l e a s e", " ", "w r i t e") is a word break.
      // Doubling it lets detection tell it from the spaces between letters (rules/wrapped.ts).
      if (item.str.trim() === "" && prev && spaced(prev.str)) text += " ";
      const start = text.length;
      text += item.str;
      const full: TextRun = { ...run, start, end: text.length };
      runs.push(full);
      fonts.push(item.fontName ?? "");
      families.set(item.fontName ?? "", familyOf(item.fontFamily));
      prev = full;
      prevEol = item.hasEOL;
    }
  });
  return { text, runs: withLearnedFractions(runs, fonts, families, metrics), ocrPages };
}

/** Cumulative start offsets (as fractions of the run width) for each UTF-16 index, plus the end. */
export function cumulativeFractions(
  str: string,
  widthOf: (ch: string) => number = glyphWidth,
): number[] {
  const out = new Array<number>(str.length + 1).fill(0);
  let total = 0;
  let i = 0;
  const widths: number[] = new Array<number>(str.length).fill(0);
  for (const ch of str) {
    const w = widthOf(ch);
    widths[i] = w;
    total += w;
    i += ch.length;
  }
  let acc = 0;
  for (let k = 0; k < str.length; k++) {
    out[k] = total === 0 ? k / str.length : acc / total;
    acc += widths[k] ?? 0;
  }
  out[str.length] = 1;
  return out;
}

/** Moves a character index outward to the nearest whitespace boundary inside the run. */
export function expandToWord(str: string, from: number, to: number): [number, number] {
  let a = from;
  let b = to;
  while (a > 0 && /\S/.test(str[a - 1] ?? " ")) a--;
  while (b < str.length && /\S/.test(str[b] ?? " ")) b++;
  return [a, b];
}

/**
 * Rectangles covering the given text ranges, built to over-cover.
 *
 * A PDF text item gives the start, direction and total width of a string, not
 * the position of each character, so positions inside it are estimated (with
 * real glyph proportions, see above). To keep a half visible character from
 * ever surviving, each range is widened to whole words within its run and each
 * box gets a full average character of padding on both ends. The output is
 * therefore sometimes a little too black, never knowingly too clear. The app
 * also shows the result so a person can check it.
 */
export function rectsForRanges(
  runs: readonly TextRun[],
  ranges: readonly { start: number; end: number }[],
): Rect[] {
  const rects: Rect[] = [];
  for (const range of ranges) {
    for (const run of runs) {
      if (run.end <= range.start || run.start >= range.end) continue;
      if (run.whole) {
        rects.push({
          page: run.page,
          x0: run.x - 1,
          y0: run.y - 1,
          x1: run.x + run.width + 1,
          y1: run.y + run.height + 1,
        });
        continue;
      }
      const len = run.str.length;
      const [from, to] = expandToWord(
        run.str,
        Math.max(range.start, run.start) - run.start,
        Math.min(range.end, run.end) - run.start,
      );
      const frac = run.fractions ?? cumulativeFractions(run.str);
      const avg = run.width / len;
      const pad = Math.max(avg, 2);
      const t0 = (frac[from] ?? 0) * run.width - pad;
      const t1 = (frac[to] ?? 1) * run.width + pad;
      // Perpendicular ("up") direction is (-dy, dx).
      const below = 0.3 * run.height + 1;
      const above = 1.0 * run.height + 1;
      const corners = [
        [t0, -below],
        [t1, -below],
        [t1, above],
        [t0, above],
      ].map(([along = 0, up = 0]) => ({
        x: run.x + along * run.dx - up * run.dy,
        y: run.y + along * run.dy + up * run.dx,
      }));
      rects.push({
        page: run.page,
        x0: Math.min(...corners.map((c) => c.x)),
        y0: Math.min(...corners.map((c) => c.y)),
        x1: Math.max(...corners.map((c) => c.x)),
        y1: Math.max(...corners.map((c) => c.y)),
      });
    }
  }
  return rects;
}

/** Bounding box, in canvas pixels, of a PDF-space rectangle under a viewport transform. */
export function toCanvasRect(
  r: Rect,
  m: readonly number[],
): { x: number; y: number; w: number; h: number } {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const pts = [
    [r.x0, r.y0],
    [r.x1, r.y0],
    [r.x1, r.y1],
    [r.x0, r.y1],
  ].map(([x = 0, y = 0]) => ({ x: a * x + c * y + e, y: b * x + d * y + f }));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Adds per-character positions learned from each font's items (see widths.ts). */
function withLearnedFractions(
  runs: readonly TextRun[],
  fonts: readonly string[],
  families: ReadonlyMap<string, Family>,
  metrics: FontMetrics,
): TextRun[] {
  const samples = new Map<string, FontSample[]>();
  runs.forEach((r, i) => {
    const font = fonts[i] ?? "";
    // Whitespace-only items carry no glyph widths: pdf.js inserts them to bridge gaps (between
    // columns, before a tab stop), and their width is the gap. One of them once shrank every
    // learned letter by 15% and shifted a box off its value.
    if (font === "" || r.height <= 0 || r.width <= 0 || r.str.trim() === "") return;
    const list = samples.get(font) ?? [];
    list.push({ str: r.str, em: r.width / r.height });
    samples.set(font, list);
  });
  const learned = new Map(
    [...samples].map(([font, list]) => [font, learnWidths(list, families.get(font))]),
  );
  return runs.map((r, i) => {
    const font = learned.get(fonts[i] ?? "");
    // Widths pdf.js drew with are exact. Learned ones are an estimate for what is not known.
    const exact = metrics.get(fonts[i] ?? "");
    if ((!font || font.widths.size === 0) && (!exact || exact.widths.size === 0)) return r;
    const family = families.get(fonts[i] ?? "") ?? "sans-serif";
    // Character spacing and horizontal scaling change every advance. When a font is drawn with
    // more than one value, the run's own is unknown, and proportions are used as they are.
    const tc = exact?.charSpacing ?? 0;
    const tz = exact?.hScale ?? 1;
    const learnedWidth = (ch: string): number => {
      const w = exact?.widths.get(ch);
      if (w !== undefined) return tz * (w + tc);
      return font?.widths.get(ch) ?? (font?.kappa ?? 1) * priorWidth(ch, family);
    };
    // Justified lines stretch the spaces of that line only. The width of the line is known,
    // so whatever the letters do not use belongs to the spaces.
    let spaces = 0;
    let letters = 0;
    for (const ch of r.str) {
      if (ch === " " || ch === "\u00A0") spaces++;
      else letters += learnedWidth(ch);
    }
    const em = r.height > 0 ? r.width / r.height : 0;
    const stretched = spaces > 0 ? (em - letters) / spaces : -1;
    const own =
      stretched >= MIN_SPACE_EM && stretched <= MAX_SPACE_EM ? stretched : learnedWidth(" ");
    const widthOf = (ch: string): number =>
      ch === " " || ch === "\u00A0" ? own : learnedWidth(ch);
    return { ...r, fractions: cumulativeFractions(r.str, widthOf) };
  });
}

/** Plausible range for the width of a space in ems. Outside it the estimate is not trusted. */
const MIN_SPACE_EM = 0.05;
const MAX_SPACE_EM = 1.5;
