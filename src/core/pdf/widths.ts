/**
 * Relative glyph widths (Helvetica AFM, per 1000 em) for ASCII 32..126. Real
 * documents use many fonts, but proportions are similar enough that this is a
 * far better position estimate than equal widths: digits are wider than the
 * average letter, "i" and "l" are narrow, "m" and "W" are wide.
 */
const ASCII_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** Times-Roman widths (AFM, per 1000 em) for ASCII 32..126. */
const TIMES_WIDTHS = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500,
  500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444, 921, 722, 667, 667, 722, 611,
  556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722,
  722, 611, 333, 278, 333, 469, 500, 333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500,
  278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
];

/** The font kinds pdf.js can tell apart. It reports them for every font, embedded or not. */
export type Family = "sans-serif" | "serif" | "monospace";

export function familyOf(fontFamily: string | undefined): Family {
  const f = (fontFamily ?? "").toLowerCase();
  if (f.includes("monospace")) return "monospace";
  if (f.includes("serif") && !f.includes("sans")) return "serif";
  return "sans-serif";
}

/** Starting guess for a character's width in ems. Learning from the document refines it. */
export function priorWidth(ch: string, family: Family): number {
  if (family === "monospace") return /\p{M}/u.test(ch) ? 0 : 0.6;
  if (family === "sans-serif") return glyphWidth(ch) / 1000;
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 32 && code <= 126) return (TIMES_WIDTHS[code - 32] ?? 500) / 1000;
  return (glyphWidth(ch) * 0.9) / 1000;
}

export function glyphWidth(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 32 && code <= 126) return ASCII_WIDTHS[code - 32] ?? 556;
  // An accented letter is about as wide as its base letter.
  const base = ch.normalize("NFD").charAt(0);
  if (base !== ch && base.charCodeAt(0) >= 32 && base.charCodeAt(0) <= 126)
    return ASCII_WIDTHS[base.charCodeAt(0) - 32] ?? 556;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch))
    return 1000;
  if (/\p{Lu}/u.test(ch)) return 667;
  if (/\p{M}/u.test(ch)) return 0;
  return 556;
}

/**
 * A PDF text item tells us where a string starts and how wide it is in total, not where each
 * character is. Guessing with one fixed font (Helvetica) is wrong for monospaced and unusual
 * fonts, and an error of one character can leave the last digit of an IBAN readable.
 *
 * Every item of a document does tell us one number: its total width. Items of the same font
 * are sums of per-character widths, so with a few hundred items the widths can be recovered
 * by regression. This is a ridge regression toward Helvetica proportions, so characters the
 * document never shows keep a sensible value. A monospaced font comes out with equal widths,
 * a narrow serif font with narrow ones, and a font we know nothing about falls back to the
 * old guess. Kerning is not modelled, so a small error remains.
 */
export interface FontSample {
  readonly str: string;
  /** Item width divided by the font size, i.e. in ems. */
  readonly em: number;
}

const MIN_SAMPLES = 3;
const RIDGE = 2;
const MAX_UNKNOWNS = 160;
/** A learned width may differ from the font-family guess by at most this factor either way. */
const BOUND = 1.6;
/** Samples further than this from the fit are dropped as artificial (merged chunks, inserted gaps). */
const OUTLIER = 0.12;
/** Samples whose width over the family guess is this many times off the median are dropped first. */
const SANE_RATIO = 3;
/**
 * Spaces are the one thing a line may stretch (justified text), so a line's total width is
 * less informative about letters the more spaces it has. Each line is weighted by 1 over its
 * variance: a measurement error proportional to its width plus a stretch per space, in ems.
 */
const MEASURE_SD = 0.01;
const SPACE_STRETCH_SD = 0.12;

function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r]?.[i] ?? 0) > Math.abs(a[p]?.[i] ?? 0)) p = r;
    [a[i], a[p]] = [a[p] ?? [], a[i] ?? []];
    [b[i], b[p]] = [b[p] ?? 0, b[i] ?? 0];
    const piv = a[i]?.[i] ?? 0;
    if (Math.abs(piv) < 1e-12) continue;
    for (let r = i + 1; r < n; r++) {
      const row = a[r];
      const f = (row?.[i] ?? 0) / piv;
      if (!row || f === 0) continue;
      for (let c = i; c < n; c++) row[c] = (row[c] ?? 0) - f * (a[i]?.[c] ?? 0);
      b[r] = (b[r] ?? 0) - f * (b[i] ?? 0);
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let acc = b[i] ?? 0;
    for (let c = i + 1; c < n; c++) acc -= (a[i]?.[c] ?? 0) * (x[c] ?? 0);
    const piv = a[i]?.[i] ?? 0;
    x[i] = Math.abs(piv) < 1e-12 ? 0 : acc / piv;
  }
  return x;
}

export interface LearnedFont {
  /** Width in ems of each character the document shows. Empty when there was too little data. */
  readonly widths: ReadonlyMap<string, number>;
  /** Scale of this font against the Helvetica prior, for characters never seen. */
  readonly kappa: number;
}

export function learnWidths(
  samples: readonly FontSample[],
  family: Family = "sans-serif",
): LearnedFont {
  const positive = samples.filter((s) => s.em > 0 && s.str.length > 0);
  // A sample far from the family guess (relative to the typical sample) is not a sum of glyph
  // widths: a gap pdf.js merged into an item, or text with large character spacing. Left in, one
  // such sample can drag the whole fit, and the outlier pass below cannot undo it when the fit is
  // already off for every row. The factor is loose enough for a monospaced font read with the
  // sans-serif guess ("iiii" is 2.7 times wider in Courier than in Helvetica).
  const ratio = (s: FontSample): number => {
    let guess = 0;
    for (const ch of s.str) guess += priorWidth(ch, family);
    return guess > 0 ? s.em / guess : 0;
  };
  const ratios = positive.map(ratio).sort((x, y) => x - y);
  const median = ratios[Math.floor(ratios.length / 2)] ?? 1;
  const usable = positive.filter((s) => {
    const r = ratio(s);
    return r > 0 && r <= median * SANE_RATIO && r >= median / SANE_RATIO;
  });
  if (usable.length < MIN_SAMPLES) return { widths: new Map(), kappa: 1 };

  const count = new Map<string, number>();
  for (const s of usable) for (const ch of s.str) count.set(ch, (count.get(ch) ?? 0) + 1);
  const chars = [...count.entries()]
    .sort((x, y) => y[1] - x[1])
    .slice(0, MAX_UNKNOWNS)
    .map(([ch]) => ch);
  const index = new Map(chars.map((ch, i) => [ch, i]));
  const prior = (ch: string): number => priorWidth(ch, family);

  const fit = (rows: readonly FontSample[]): number[] => {
    // Global scale between this font and the prior (a monospaced font is wider than Helvetica).
    let em = 0;
    let guess = 0;
    for (const r of rows) {
      em += r.em;
      for (const ch of r.str) guess += prior(ch);
    }
    const kappa = guess > 0 ? em / guess : 1;
    const m = chars.length;
    const a = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const b = new Array<number>(m).fill(0);
    let totalWeight = 0;
    for (const r of rows) {
      const n = new Map<number, number>();
      let fixed = 0;
      let spaces = 0;
      for (const ch of r.str) if (ch === " " || ch === "\u00A0") spaces++;
      const weight = 1 / ((MEASURE_SD * r.em) ** 2 + (spaces * SPACE_STRETCH_SD) ** 2);
      totalWeight += weight;
      for (const ch of r.str) {
        const k = index.get(ch);
        if (k === undefined) fixed += kappa * prior(ch);
        else n.set(k, (n.get(k) ?? 0) + 1);
      }
      const target = r.em - fixed;
      for (const [i, ni] of n) {
        const row = a[i];
        if (!row) continue;
        for (const [j, nj] of n) row[j] = (row[j] ?? 0) + weight * ni * nj;
        b[i] = (b[i] ?? 0) + weight * ni * target;
      }
    }
    const ridge = RIDGE * (totalWeight / Math.max(rows.length, 1));
    for (let i = 0; i < m; i++) {
      const row = a[i];
      if (!row) continue;
      row[i] = (row[i] ?? 0) + ridge;
      b[i] = (b[i] ?? 0) + ridge * kappa * prior(chars[i] ?? " ");
    }
    const solved = solve(a, b);
    // Rare characters are barely determined by the data: keep them near the family guess.
    return solved.map((v, i) => {
      const guess = kappa * prior(chars[i] ?? " ");
      return guess === 0 ? 0 : Math.min(Math.max(v, guess / BOUND), guess * BOUND);
    });
  };

  const predict = (w: readonly number[], str: string, kappa: number): number => {
    let t = 0;
    for (const ch of str) {
      const k = index.get(ch);
      t += k === undefined ? kappa * prior(ch) : Math.max(w[k] ?? 0, 0);
    }
    return t;
  };

  let rows = usable;
  let w = fit(rows);
  for (let pass = 0; pass < 2; pass++) {
    const kappa =
      w.reduce((s, v) => s + v, 0) /
      Math.max(
        chars.reduce((s, ch) => s + prior(ch), 0),
        1e-9,
      );
    const kept = rows.filter((r) => Math.abs(predict(w, r.str, kappa) - r.em) <= OUTLIER * r.em);
    if (kept.length === rows.length || kept.length < MIN_SAMPLES) break;
    rows = kept;
    w = fit(rows);
  }
  const kappa =
    w.reduce((s, v) => s + v, 0) /
    Math.max(
      chars.reduce((s, ch) => s + prior(ch), 0),
      1e-9,
    );
  return { widths: new Map(chars.map((ch, i) => [ch, Math.max(w[i] ?? 0, 0)])), kappa };
}
