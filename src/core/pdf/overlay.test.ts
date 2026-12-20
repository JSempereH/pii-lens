import { describe, expect, it } from "vitest";
import { buildDocumentText, rectsForRanges, toCanvasRect, type RawItem } from "./geometry";
import {
  boxesForRange,
  fromCanvasRect,
  mergeLineBoxes,
  rangeUnderRect,
  unionRange,
  type Layout,
} from "./overlay";

const item = (str: string, x: number, y: number, width: number): RawItem => ({
  str,
  transform: [12, 0, 0, 12, x, y],
  width,
  height: 12,
  hasEOL: false,
});

function need<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("expected a value");
  return v;
}

/** "Name Juan Perez Garcia" on one line, monospace-like widths (6 per character). */
const LINE = "Name Juan Perez Garcia end";
function layout(): { layout: Layout; text: string } {
  const built = buildDocumentText([[item(LINE, 72, 700, LINE.length * 6)]]);
  return { layout: { runs: built.runs, ocrPages: built.ocrPages }, text: built.text };
}

/** A box around characters [from, to) of the line, tight (no padding). */
const around = (from: number, to: number) => ({
  page: 0,
  x0: 72 + from * 6,
  x1: 72 + to * 6,
  y0: 698,
  y1: 712,
});

describe("rangeUnderRect", () => {
  it("returns the words whose characters lie in a freshly drawn box", () => {
    const { layout: l, text } = layout();
    const r = rangeUnderRect(l, around(5, 9));
    expect(r).not.toBeNull();
    expect(text.slice(r?.start, r?.end)).toBe("Juan");
  });

  it("widens a box that cuts a word to the whole word, as the export does", () => {
    const { layout: l, text } = layout();
    const r = rangeUnderRect(l, around(11, 13));
    expect(text.slice(r?.start, r?.end)).toBe("Perez");
  });

  it("covers several words when the box spans them", () => {
    const { layout: l, text } = layout();
    const r = rangeUnderRect(l, around(5, 22));
    expect(text.slice(r?.start, r?.end)).toBe("Juan Perez Garcia");
  });

  it("returns null over empty space and on another page", () => {
    const { layout: l } = layout();
    expect(rangeUnderRect(l, { page: 0, x0: 400, x1: 450, y0: 698, y1: 712 })).toBeNull();
    expect(rangeUnderRect(l, { ...around(5, 9), page: 1 })).toBeNull();
  });

  it("with inset, a box built from a finding selects the same finding, not its neighbours", () => {
    const { layout: l, text } = layout();
    const start = LINE.indexOf("Perez");
    const [box] = boxesForRange(l, { start, end: start + 5 });
    expect(box).toBeDefined();
    const r = rangeUnderRect(l, need(box), true);
    expect(text.slice(r?.start, r?.end)).toBe("Perez");
  });

  it("shrinking a box from the right edge hides fewer words", () => {
    const { layout: l, text } = layout();
    const start = LINE.indexOf("Juan");
    const end = LINE.indexOf("Garcia") + 6;
    const [box] = boxesForRange(l, { start, end });
    const b = need(box);
    const shrunk = { ...b, x1: b.x1 - 6 * 7 };
    const r = rangeUnderRect(l, shrunk, true);
    expect(text.slice(r?.start, r?.end)).toBe("Juan Perez");
  });
});

describe("boxes", () => {
  it("boxesForRange draws exactly what rectsForRanges draws", () => {
    const { layout: l } = layout();
    const range = { start: 5, end: 9 };
    expect(boxesForRange(l, range)).toEqual(rectsForRanges(l.runs, [range]));
  });

  it("mergeLineBoxes joins touching boxes on one line and keeps other lines apart", () => {
    const a = { page: 0, x0: 10, x1: 50, y0: 100, y1: 112 };
    const b = { page: 0, x0: 51, x1: 90, y0: 100, y1: 112 };
    const c = { page: 0, x0: 10, x1: 50, y0: 70, y1: 82 };
    const merged = mergeLineBoxes([a, b, c]);
    expect(merged).toHaveLength(2);
    expect(merged.find((r) => r.y0 === 100)).toMatchObject({ x0: 10, x1: 90 });
  });

  it("fromCanvasRect inverts toCanvasRect", () => {
    const m = [1.5, 0, 0, -1.5, -10, 1200];
    const rect = { page: 3, x0: 72, y0: 600, x1: 200, y1: 640 };
    const css = toCanvasRect(rect, m);
    const back = fromCanvasRect(3, css, m);
    expect(back.x0).toBeCloseTo(rect.x0);
    expect(back.y0).toBeCloseTo(rect.y0);
    expect(back.x1).toBeCloseTo(rect.x1);
    expect(back.y1).toBeCloseTo(rect.y1);
  });

  it("unionRange ignores nulls", () => {
    expect(unionRange([null, { start: 5, end: 9 }, { start: 2, end: 4 }])).toEqual({
      start: 2,
      end: 9,
    });
    expect(unionRange([null])).toBeNull();
  });
});
