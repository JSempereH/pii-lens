/**
 * Real glyph widths, read from what pdf.js draws.
 *
 * Text items give the width of a whole string, not of each character, and estimating the
 * characters (see widths.ts) can be off by a character or two on long lines in an unusual font:
 * enough to leave the last digit of an IBAN outside its box. The operator list pdf.js builds to
 * draw a page has every glyph with its Unicode value and its advance width, so for the fonts a
 * page uses, the width of each character is known exactly. This module collects them, plus the
 * character spacing (Tc) and horizontal scaling (Tz) each font is drawn with, which change every
 * advance as well.
 */

export interface FontInfo {
  /** Advance of each character in ems, as the font defines it (no spacing, no scaling). */
  readonly widths: Map<string, number>;
  /** Character spacing in ems added after every glyph, or undefined when it varies. */
  charSpacing: number | undefined;
  /** Horizontal scaling (1 = none), or undefined when it varies. */
  hScale: number | undefined;
  /** Internal: whether a spacing has been seen yet. */
  seen: boolean;
}

/** Per pdf.js font name (the `fontName` of text items). */
export type FontMetrics = Map<string, FontInfo>;

/** The operator codes this needs, from pdf.js `OPS`. */
export interface TextOps {
  readonly showText: number;
  readonly setFont: number;
  readonly save: number;
  readonly restore: number;
  readonly setCharSpacing: number;
  readonly setHScale: number;
}

interface Glyph {
  readonly unicode?: unknown;
  readonly width?: unknown;
}

const isGlyph = (g: unknown): g is Glyph => typeof g === "object" && g !== null && "width" in g;

interface State {
  font: string | null;
  size: number;
  charSpacing: number;
  hScale: number;
}

/** Two spacings closer than this (in ems) are the same. */
const SAME = 1e-3;

/**
 * Adds the glyph widths and spacings of one operator list to `into`.
 *
 * `scaleOf` gives a font's glyph-to-text-space factor (fontMatrix[0], 0.001 for most fonts), or
 * undefined when the font is not known, in which case its glyphs are skipped.
 */
export function collectGlyphWidths(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  ops: TextOps,
  scaleOf: (font: string) => number | undefined,
  into: FontMetrics,
): void {
  let state: State = { font: null, size: 0, charSpacing: 0, hScale: 1 };
  const stack: State[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    const a0: unknown = Array.isArray(args) ? args[0] : undefined;
    const a1: unknown = Array.isArray(args) ? args[1] : undefined;
    if (fn === ops.save) stack.push({ ...state });
    else if (fn === ops.restore) state = stack.pop() ?? state;
    else if (fn === ops.setFont && typeof a0 === "string")
      state = { ...state, font: a0, size: typeof a1 === "number" ? Math.abs(a1) : 0 };
    else if (fn === ops.setCharSpacing && typeof a0 === "number")
      state = { ...state, charSpacing: a0 };
    else if (fn === ops.setHScale && typeof a0 === "number") state = { ...state, hScale: a0 / 100 };
    else if (fn === ops.showText && state.font !== null && Array.isArray(a0)) {
      const scale = scaleOf(state.font);
      if (scale === undefined || !(scale > 0) || !(state.size > 0)) continue;
      let info = into.get(state.font);
      if (!info) {
        info = { widths: new Map(), charSpacing: 0, hScale: 1, seen: false };
        into.set(state.font, info);
      }
      const spacing = state.charSpacing / state.size;
      if (!info.seen) {
        info.charSpacing = spacing;
        info.hScale = state.hScale;
        info.seen = true;
      } else {
        if (info.charSpacing !== undefined && Math.abs(info.charSpacing - spacing) > SAME)
          info.charSpacing = undefined;
        if (info.hScale !== undefined && Math.abs(info.hScale - state.hScale) > SAME)
          info.hScale = undefined;
      }
      for (const g of a0 as unknown[]) {
        if (!isGlyph(g) || typeof g.unicode !== "string" || typeof g.width !== "number") continue;
        // A ligature ("fi") is one glyph for two characters of the text, which pdf.js spells out.
        const text = /^[\uFB00-\uFB06]$/.test(g.unicode) ? g.unicode.normalize("NFKC") : g.unicode;
        // Code points, not UTF-16 units: one width per character as text items count them.
        const chars = Array.from(text);
        if (chars.length === 0 || !(g.width >= 0)) continue;
        const em = (g.width * scale) / chars.length;
        for (const ch of chars) if (!info.widths.has(ch)) info.widths.set(ch, em);
      }
    }
  }
}

/** The characters a page draws, in drawing order, spaces included. */
export function drawnText(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  ops: TextOps,
): string {
  let out = "";
  for (let i = 0; i < fnArray.length; i++) {
    const args = argsArray[i];
    if (fnArray[i] !== ops.showText || !Array.isArray(args) || !Array.isArray(args[0])) continue;
    for (const g of args[0] as unknown[])
      if (isGlyph(g) && typeof g.unicode === "string") out += g.unicode;
  }
  return out.normalize("NFKC");
}

/** An item pdf.js read as letter-spaced: single characters, each followed by one space. */
const LETTER_SPACED = /^\S(?: \S){3,}$/;

/**
 * Letter-spaced text ("tracking") comes out of pdf.js as "H o t l i n e + 3 4 6 1 2": a space
 * after every character, and the spaces between words lost among them. When the page draws its
 * spaces as glyphs, the drawn text still has them, and each word gap is marked again with a
 * second space ("H o t l i n e  + 3 4  6 1 2"), which detection reads as a word break (see
 * rules/wrapped.ts). The item keeps its characters in the same order, so its geometry holds.
 */
export function restoreWordGaps<T extends { readonly str: string }>(
  items: readonly T[],
  drawn: string,
): T[] {
  if (!items.some((it) => LETTER_SPACED.test(it.str))) return [...items];
  // The drawn characters without spaces, and for each one whether a space was drawn before it.
  let flat = "";
  const spaceBefore: boolean[] = [];
  let pending = false;
  for (const ch of drawn) {
    if (/\s/.test(ch)) {
      pending = true;
      continue;
    }
    flat += ch;
    // One entry per UTF-16 unit, as indexOf counts them.
    spaceBefore.push(...Array.from({ length: ch.length }, () => pending));
    pending = false;
  }
  let cursor = 0;
  return items.map((it) => {
    const letters = it.str.replace(/ /g, "");
    if (!LETTER_SPACED.test(it.str)) {
      const at = letters === "" ? -1 : flat.indexOf(letters, cursor);
      if (at >= 0) cursor = at + letters.length;
      return it;
    }
    const at = flat.indexOf(letters, cursor);
    if (at < 0) return it;
    cursor = at + letters.length;
    let str = "";
    let k = at;
    for (const ch of letters) {
      if (str !== "") str += spaceBefore[k] ? "  " : " ";
      str += ch;
      k += ch.length;
    }
    return str === it.str ? it : { ...it, str };
  });
}
