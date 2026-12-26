import type { TextOps } from "./metrics";

/**
 * Where every glyph and every picture of a page is drawn.
 *
 * pdf.js gives text as strings with a start and a width. The position of a character inside the
 * string had to be estimated from glyph widths, which misses kerning, and the box needed a wide
 * margin that also covered letters of the words next to it. The operator list has everything
 * needed to follow the text position exactly as the renderer does, so this module replays it:
 * the result is the start and end of each glyph on its baseline, in PDF user space.
 *
 * The same walk records where pictures are drawn, because text inside a picture (a scan with a
 * digital stamp on top, a photo of an identity card) is not in the text layer.
 */

type Matrix = readonly [number, number, number, number, number, number];

/** Operator codes used here, from pdf.js `OPS`. */
export interface PageOps extends TextOps {
  readonly transform: number;
  readonly setWordSpacing: number;
  readonly setLeading: number;
  readonly setTextRise: number;
  readonly beginText: number;
  readonly moveText: number;
  readonly setLeadingMoveText: number;
  readonly setTextMatrix: number;
  readonly nextLine: number;
  readonly setGState: number;
  readonly paintFormXObjectBegin: number;
  readonly paintFormXObjectEnd: number;
  readonly beginAnnotation: number;
  readonly endAnnotation: number;
  readonly paintImageXObject: number;
  readonly paintInlineImageXObject: number;
  readonly paintImageMaskXObject: number;
  readonly paintImageXObjectRepeat: number;
  readonly paintImageMaskXObjectRepeat: number;
  readonly paintImageMaskXObjectGroup: number;
  readonly paintInlineImageXObjectGroup: number;
}

/** One UTF-16 unit of drawn text (never white space) and its baseline segment in user space. */
export interface DrawnUnit {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface Area {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface DrawnPage {
  /** The drawn characters without white space, in drawing order; `units` has one entry for each. */
  readonly text: string;
  readonly units: readonly DrawnUnit[];
  /** Bounding boxes of the pictures. */
  readonly images: readonly Area[];
}

interface State {
  ctm: Matrix;
  tm: Matrix;
  x: number;
  y: number;
  lineX: number;
  lineY: number;
  font: string | null;
  size: number;
  direction: 1 | -1;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** The matrix that applies `n` first and `m` after it. */
function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

const apply = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

/** A matrix from an array or typed array of six numbers. */
function asMatrix(v: unknown): Matrix | null {
  if (typeof v !== "object" || v === null || !("length" in v) || v.length !== 6) return null;
  const n = Array.from(v as ArrayLike<unknown>);
  return n.every((k) => typeof k === "number") ? (n as unknown as Matrix) : null;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Bounding box of the unit square, which is where an image is drawn. */
function unitSquare(m: Matrix): Area {
  const p = [apply(m, 0, 0), apply(m, 1, 0), apply(m, 1, 1), apply(m, 0, 1)];
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Transforms of a repeated or grouped image, relative to the current one. */
function placements(fn: number, args: readonly unknown[], ops: PageOps): Matrix[] {
  const pairs = (
    positions: unknown,
    [a, b, c, d]: readonly [number, number, number, number],
  ): Matrix[] => {
    if (typeof positions !== "object" || positions === null || !("length" in positions)) return [];
    const p = Array.from(positions as ArrayLike<unknown>);
    const out: Matrix[] = [];
    for (let i = 0; i + 1 < p.length; i += 2) out.push([a, b, c, d, num(p[i]), num(p[i + 1])]);
    return out;
  };
  if (fn === ops.paintImageXObjectRepeat) return pairs(args[3], [num(args[1]), 0, 0, num(args[2])]);
  if (fn === ops.paintImageMaskXObjectRepeat)
    return pairs(args[5], [num(args[1]), num(args[2]), num(args[3]), num(args[4])]);
  const group = fn === ops.paintImageMaskXObjectGroup ? args[0] : args[1];
  return (Array.isArray(group) ? (group as unknown[]) : []).flatMap((g) => {
    const m =
      typeof g === "object" && g !== null && "transform" in g ? asMatrix(g.transform) : null;
    return m ? [m] : [];
  });
}

/**
 * Replays an operator list.
 *
 * `scaleOf` gives a font's glyph-to-text-space factor, or undefined for fonts whose glyphs cannot
 * be placed here (not loaded, or written vertically): their text is left out, and the caller falls
 * back to the estimate for it.
 */
export function readDrawnPage(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  ops: PageOps,
  scaleOf: (font: string) => number | undefined,
): DrawnPage {
  let s: State = {
    ctm: IDENTITY,
    tm: IDENTITY,
    x: 0,
    y: 0,
    lineX: 0,
    lineY: 0,
    font: null,
    size: 0,
    direction: 1,
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    leading: 0,
    rise: 0,
  };
  const stack: State[] = [];
  let text = "";
  const units: DrawnUnit[] = [];
  const images: Area[] = [];
  let annotation = 0;

  const setFont = (name: unknown, size: unknown): void => {
    if (typeof name !== "string" || typeof size !== "number") return;
    s.font = name;
    s.size = Math.abs(size);
    s.direction = size < 0 ? -1 : 1;
  };
  const move = (x: number, y: number): void => {
    s.x = s.lineX += x;
    s.y = s.lineY += y;
  };
  const show = (glyphs: readonly unknown[]): void => {
    const scale = s.font === null ? undefined : scaleOf(s.font);
    if (scale === undefined) return;
    const m = multiply(s.ctm, s.tm);
    const h = s.hScale * s.direction;
    let x = 0;
    for (const g of glyphs) {
      if (typeof g === "number") {
        x -= (g * s.size) / 1000;
        continue;
      }
      if (typeof g !== "object" || g === null) continue;
      const glyph = g as { unicode?: unknown; width?: unknown; isSpace?: unknown };
      const own = num(glyph.width) * s.size * scale;
      const spacing = (glyph.isSpace === true ? s.wordSpacing : 0) + s.charSpacing;
      const unicode = typeof glyph.unicode === "string" ? glyph.unicode : "";
      const chars = unicode.normalize("NFKC").replace(/\s+/gu, "");
      // A ligature is one glyph for several characters: they share its width evenly.
      for (let k = 0; k < chars.length; k++) {
        const y = s.y + s.rise;
        const [x0, y0] = apply(m, s.x + (x + (own * k) / chars.length) * h, y);
        const [x1, y1] = apply(m, s.x + (x + (own * (k + 1)) / chars.length) * h, y);
        units.push({ x0, y0, x1, y1 });
      }
      text += chars;
      x += own + spacing * s.direction;
    }
    s.x += x * h;
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i] ?? -1;
    const raw = argsArray[i];
    const args: readonly unknown[] = Array.isArray(raw) ? raw : [];
    // Annotations are read on their own (see annotationItems) and drawn after the page.
    if (fn === ops.beginAnnotation) annotation++;
    else if (fn === ops.endAnnotation) annotation = Math.max(0, annotation - 1);
    if (annotation > 0) continue;
    switch (fn) {
      case ops.save:
        stack.push({ ...s });
        break;
      case ops.restore:
      case ops.paintFormXObjectEnd:
        s = stack.pop() ?? s;
        break;
      case ops.paintFormXObjectBegin: {
        stack.push({ ...s });
        const m = asMatrix(args[0]);
        if (m) s.ctm = multiply(s.ctm, m);
        break;
      }
      case ops.transform: {
        const m = asMatrix(args);
        if (m) s.ctm = multiply(s.ctm, m);
        break;
      }
      case ops.beginText:
        s.tm = IDENTITY;
        s.x = s.lineX = s.y = s.lineY = 0;
        break;
      case ops.setTextMatrix: {
        const m = asMatrix(args[0]) ?? asMatrix(args);
        if (m) s.tm = m;
        s.x = s.lineX = s.y = s.lineY = 0;
        break;
      }
      case ops.moveText:
        move(num(args[0]), num(args[1]));
        break;
      case ops.setLeadingMoveText:
        s.leading = num(args[1]);
        move(num(args[0]), num(args[1]));
        break;
      case ops.setLeading:
        s.leading = -num(args[0]);
        break;
      case ops.nextLine:
        move(0, s.leading);
        break;
      case ops.setFont:
        setFont(args[0], args[1]);
        break;
      case ops.setGState:
        for (const entry of Array.isArray(args[0]) ? (args[0] as unknown[]) : [])
          if (Array.isArray(entry) && entry[0] === "Font" && Array.isArray(entry[1]))
            setFont(entry[1][0], entry[1][1]);
        break;
      case ops.setCharSpacing:
        s.charSpacing = num(args[0]);
        break;
      case ops.setWordSpacing:
        s.wordSpacing = num(args[0]);
        break;
      case ops.setHScale:
        s.hScale = num(args[0]) / 100;
        break;
      case ops.setTextRise:
        s.rise = num(args[0]);
        break;
      case ops.showText:
        if (Array.isArray(args[0])) show(args[0] as unknown[]);
        break;
      case ops.paintImageXObject:
      case ops.paintInlineImageXObject:
      case ops.paintImageMaskXObject:
        images.push(unitSquare(s.ctm));
        break;
      case ops.paintImageXObjectRepeat:
      case ops.paintImageMaskXObjectRepeat:
      case ops.paintImageMaskXObjectGroup:
      case ops.paintInlineImageXObjectGroup:
        for (const m of placements(fn, args, ops)) images.push(unitSquare(multiply(s.ctm, m)));
        break;
    }
  }
  return { text, units, images };
}

/** Exact extent of each character of a text item along its baseline, in points from its origin. */
export interface GlyphExtents {
  /** One entry per UTF-16 unit. White space spans the gap between its neighbours. */
  readonly starts: readonly number[];
  readonly ends: readonly number[];
  /** Distance to the nearest drawn character on the same baseline, outside this item. */
  readonly before: number;
  readonly after: number;
}

interface Placed {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
  readonly width: number;
  readonly height: number;
}

/** Finds the glyphs of each text item of a page. Null where they do not match beyond doubt. */
export function matchGlyphs(drawn: DrawnPage, items: readonly Placed[]): (GlyphExtents | null)[] {
  // Units by the height of their baseline, to look up what is next to an item quickly.
  const rows = new Map<number, number[]>();
  drawn.units.forEach((u, i) => {
    const key = Math.round(u.y0);
    const row = rows.get(key);
    if (row) row.push(i);
    else rows.set(key, [i]);
  });

  let cursor = 0;
  return items.map((it) => {
    const letters = it.str.normalize("NFKC").replace(/\s+/gu, "");
    if (letters === "" || !(it.height > 0)) return null;
    const along = (x: number, y: number): number => (x - it.x) * it.dx + (y - it.y) * it.dy;
    const across = (x: number, y: number): number => -(x - it.x) * it.dy + (y - it.y) * it.dx;
    const onLine = (u: DrawnUnit | undefined, limit: number): u is DrawnUnit =>
      u !== undefined &&
      Math.abs(across(u.x0, u.y0)) < limit * it.height &&
      Math.abs(across(u.x1, u.y1)) < limit * it.height;
    const fits = (at: number): boolean => {
      const first = drawn.units[at];
      const last = drawn.units[at + letters.length - 1];
      return (
        onLine(first, 0.6) &&
        onLine(last, 0.6) &&
        Math.abs(along(first.x0, first.y0)) < 0.7 * it.height &&
        Math.abs(along(last.x1, last.y1) - it.width) < 0.7 * it.height
      );
    };
    const search = (from: number): number => {
      let at = drawn.text.indexOf(letters, from);
      for (let tries = 0; at >= 0 && !fits(at) && tries < 2000; tries++)
        at = drawn.text.indexOf(letters, at + 1);
      return at >= 0 && fits(at) ? at : -1;
    };
    let at = search(cursor);
    if (at < 0 && cursor > 0) at = search(0);
    if (at < 0) return null;
    cursor = at + letters.length;

    const starts: number[] = [];
    const ends: number[] = [];
    let k = at;
    for (const ch of it.str) {
      const n = ch.normalize("NFKC").replace(/\s+/gu, "").length;
      if (n === 0) {
        starts.push(...Array<number>(ch.length).fill(NaN));
        ends.push(...Array<number>(ch.length).fill(NaN));
        continue;
      }
      const first = drawn.units[k];
      const last = drawn.units[k + n - 1];
      if (!first || !last) return null;
      const a = along(first.x0, first.y0);
      const b = along(last.x1, last.y1);
      starts.push(...Array<number>(ch.length).fill(Math.min(a, b)));
      ends.push(...Array<number>(ch.length).fill(Math.max(a, b)));
      k += n;
    }
    // Normalizing the whole string and each character must agree, or the offsets are off.
    if (k !== cursor) return null;
    let i = 0;
    while (i < starts.length) {
      if (!Number.isNaN(starts[i])) {
        i++;
        continue;
      }
      let next = i;
      while (next < starts.length && Number.isNaN(starts[next])) next++;
      const from = i > 0 ? (ends[i - 1] ?? 0) : 0;
      const to = Math.max(from, next < starts.length ? (starts[next] ?? from) : it.width);
      for (let j = i; j < next; j++) {
        starts[j] = from + ((to - from) * (j - i)) / (next - i);
        ends[j] = from + ((to - from) * (j - i + 1)) / (next - i);
      }
      i = next;
    }

    const left = along(drawn.units[at]?.x0 ?? 0, drawn.units[at]?.y0 ?? 0);
    const tail = drawn.units[cursor - 1];
    const right = tail ? along(tail.x1, tail.y1) : it.width;
    let before = Infinity;
    let after = Infinity;
    const look = (index: number): void => {
      if (index >= at && index < cursor) return;
      const u = drawn.units[index];
      if (!onLine(u, 0.5)) return;
      const a = along(u.x0, u.y0);
      const b = along(u.x1, u.y1);
      const middle = (a + b) / 2;
      if (middle < left) before = Math.min(before, Math.max(0, left - Math.max(a, b)));
      else if (middle > right) after = Math.min(after, Math.max(0, Math.min(a, b) - right));
    };
    if (Math.abs(it.dy) < 1e-3) {
      const reach = Math.ceil(0.5 * it.height) + 1;
      for (let y = Math.round(it.y) - reach; y <= Math.round(it.y) + reach; y++)
        rows.get(y)?.forEach(look);
    } else
      drawn.units.forEach((_, index) => {
        look(index);
      });
    return { starts, ends, before, after };
  });
}
