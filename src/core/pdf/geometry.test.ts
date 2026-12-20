import { describe, expect, it } from "vitest";
import {
  buildDocumentText,
  glyphWidth,
  rectsForRanges,
  toCanvasRect,
  type RawItem,
} from "./geometry";

const item = (
  str: string,
  x: number,
  y: number,
  width: number,
  extra: Partial<RawItem> = {},
): RawItem => ({
  str,
  transform: [12, 0, 0, 12, x, y],
  width,
  height: 12,
  hasEOL: false,
  ...extra,
});

describe("buildDocumentText", () => {
  it("joins with a space across a gap, with nothing when items touch, with a newline on a new line", () => {
    const { text } = buildDocumentText([
      [
        item("Hello", 72, 700, 30),
        item("world", 110, 700, 30),
        item("foo", 140, 700, 18),
        item("bar", 72, 676, 18),
      ],
    ]);
    expect(text).toBe(
      "Hello world foo\nbar".replace("world foo", "worldfoo").replace("Hello world", "Hello world"),
    );
  });

  it("uses hasEOL and separates pages with a blank line", () => {
    const { text } = buildDocumentText([
      [item("a", 72, 700, 6, { hasEOL: true }), item("b", 72, 700, 6)],
      [item("c", 72, 700, 6)],
    ]);
    expect(text).toBe("a\nb\n\nc");
  });

  it("records the exact offset of every run", () => {
    const { text, runs } = buildDocumentText([
      [item("one", 72, 700, 18), item("two", 100, 700, 18)],
    ]);
    for (const r of runs) expect(text.slice(r.start, r.end)).toBe(r.str);
  });

  it("skips empty strings", () => {
    expect(buildDocumentText([[item("", 0, 0, 0), item("x", 0, 0, 6)]]).text).toBe("x");
  });
});

describe("rectsForRanges", () => {
  const { runs } = buildDocumentText([[item("abcdefghij", 100, 500, 100)]]);

  it("covers the characters in range, whole words, and a little more", () => {
    // "abcdefghij" is one word, so the whole run is covered plus padding.
    const [r] = rectsForRanges(runs, [{ start: 2, end: 5 }]);
    expect(r?.x0).toBeLessThan(100);
    expect(r?.x1).toBeGreaterThan(200);
    expect(r?.y0).toBeLessThan(500); // below the baseline for descenders
    expect(r?.y1).toBeGreaterThan(512); // above the cap height
  });

  it("expands to word edges only inside a run, and pads by a character", () => {
    const sentence = buildDocumentText([
      [item("see maria.example@example.org now", 100, 500, 330)],
    ]);
    const at = sentence.text.indexOf("maria");
    const [r] = rectsForRanges(sentence.runs, [{ start: at, end: at + 25 }]);
    // Starts after "see " (about 4 chars in) minus padding, ends before " now".
    expect(r?.x0).toBeGreaterThan(100);
    expect(r?.x1).toBeLessThan(100 + 330);
    expect((r?.x1 ?? 0) - (r?.x0 ?? 0)).toBeGreaterThan(200);
  });

  it("uses real glyph widths: digits are wider than letters like i and l", () => {
    expect(glyphWidth("5")).toBeGreaterThan(glyphWidth("i"));
    expect(glyphWidth("m")).toBeGreaterThan(glyphWidth("l"));
    expect(glyphWidth("W")).toBeGreaterThan(glyphWidth("w"));
    expect(glyphWidth("好")).toBe(1000);
    expect(glyphWidth("\u0301")).toBe(0);
  });

  it("never leaves the last digits of a number outside the box (the failure seen in review)", () => {
    // Helvetica 12pt: "IBAN ES91 ... 1332 for" laid out with the real widths.
    const str = "IBAN ES91 2100 0418 4502 0005 1332 for Jane";
    const advance = (s: string): number =>
      Array.from(s).reduce((n, c) => n + glyphWidth(c), 0) * 0.012;
    const total = advance(str);
    const run = buildDocumentText([[item(str, 72, 700, total)]]);
    const value = "ES91 2100 0418 4502 0005 1332";
    const at = str.indexOf(value);
    const [r] = rectsForRanges(run.runs, [{ start: at, end: at + value.length }]);
    const trueX0 = 72 + advance(str.slice(0, at));
    const trueX1 = 72 + advance(str.slice(0, at + value.length));
    expect(r?.x0).toBeLessThanOrEqual(trueX0 - 1);
    expect(r?.x1).toBeGreaterThanOrEqual(trueX1 + 1);
  });

  it("covers a range that spans several runs, one rectangle per run", () => {
    const two = buildDocumentText([[item("abc", 100, 500, 30), item("def", 140, 500, 30)]]);
    expect(rectsForRanges(two.runs, [{ start: 1, end: 5 }])).toHaveLength(2);
  });

  it("returns nothing for ranges outside the text", () => {
    expect(rectsForRanges(runs, [{ start: 50, end: 60 }])).toEqual([]);
  });

  it("handles rotated text by rotating the box with it", () => {
    const rotated = buildDocumentText([
      [
        {
          str: "abcdefghij",
          transform: [0, 12, -12, 0, 300, 100],
          width: 100,
          height: 12,
          hasEOL: false,
        },
      ],
    ]);
    const [r] = rectsForRanges(rotated.runs, [{ start: 0, end: 10 }]);
    // Text runs upward from (300,100): the box is tall and narrow.
    expect((r?.y1 ?? 0) - (r?.y0 ?? 0)).toBeGreaterThan(100);
    expect((r?.x1 ?? 0) - (r?.x0 ?? 0)).toBeLessThan(30);
  });

  it("keeps a minimum padding for very narrow glyph widths", () => {
    const narrow = buildDocumentText([[item("i i i i", 100, 500, 16)]]);
    const [r] = rectsForRanges(narrow.runs, [{ start: 2, end: 3 }]);
    expect((r?.x1 ?? 0) - (r?.x0 ?? 0)).toBeGreaterThanOrEqual(6);
  });
});

describe("toCanvasRect", () => {
  const rect = { page: 0, x0: 100, y0: 500, x1: 200, y1: 520 };

  it("flips the y axis for a standard page viewport at 2x", () => {
    // pdf.js viewport for a 792pt tall page at scale 2: y' = -2y + 1584
    const box = toCanvasRect(rect, [2, 0, 0, -2, 0, 1584]);
    expect(box).toEqual({ x: 200, y: 544, w: 200, h: 40 });
  });

  it("handles a rotated page (90 degrees) by taking the bounding box", () => {
    const box = toCanvasRect(rect, [0, 2, 2, 0, 0, 0]);
    expect(box.w).toBeCloseTo(40);
    expect(box.h).toBeCloseTo(200);
  });
});
