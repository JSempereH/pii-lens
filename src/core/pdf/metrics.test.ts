import { describe, expect, it } from "vitest";
import { buildDocumentText, rectsForRanges, type RawItem } from "./geometry";
import { collectGlyphWidths, restoreWordGaps, type FontMetrics, type TextOps } from "./metrics";

const OPS: TextOps = {
  save: 10,
  restore: 11,
  setCharSpacing: 33,
  setHScale: 35,
  setFont: 37,
  showText: 44,
};

const glyphs = (s: string, width: (ch: string) => number) =>
  Array.from(s, (ch) => ({ unicode: ch, width: width(ch) }));

describe("glyph widths read from the operator list", () => {
  it("records each character's width in ems, per font", () => {
    const metrics: FontMetrics = new Map();
    collectGlyphWidths(
      [OPS.setFont, OPS.showText, OPS.setFont, OPS.showText],
      [
        ["F1", 10],
        [glyphs("ab", (c) => (c === "a" ? 500 : 250))],
        ["F2", 12],
        [glyphs("a", () => 600)],
      ],
      OPS,
      () => 0.001,
      metrics,
    );
    expect(metrics.get("F1")?.widths.get("a")).toBeCloseTo(0.5);
    expect(metrics.get("F1")?.widths.get("b")).toBeCloseTo(0.25);
    expect(metrics.get("F2")?.widths.get("a")).toBeCloseTo(0.6);
  });

  it("uses the font matrix, splits a ligature, and restores the font after Q", () => {
    const metrics: FontMetrics = new Map();
    collectGlyphWidths(
      [OPS.setFont, OPS.save, OPS.setFont, OPS.restore, OPS.showText],
      [["F1", 10], [], ["F2", 10], [], [[{ unicode: "ﬁ", width: 1024 }, -200]]],
      OPS,
      (f) => (f === "F1" ? 1 / 2048 : 0.001),
      metrics,
    );
    expect(metrics.has("F2")).toBe(false);
    expect(metrics.get("F1")?.widths.get("f")).toBeCloseTo(0.25);
    expect(metrics.get("F1")?.widths.get("i")).toBeCloseTo(0.25);
  });

  it("keeps a font's character spacing and scaling when they never change, else forgets them", () => {
    const metrics: FontMetrics = new Map();
    collectGlyphWidths(
      [OPS.setFont, OPS.setCharSpacing, OPS.setHScale, OPS.showText, OPS.showText],
      [["F1", 10], [1.5], [80], [glyphs("a", () => 500)], [glyphs("b", () => 500)]],
      OPS,
      () => 0.001,
      metrics,
    );
    expect(metrics.get("F1")?.charSpacing).toBeCloseTo(0.15);
    expect(metrics.get("F1")?.hScale).toBeCloseTo(0.8);
    collectGlyphWidths(
      [OPS.setFont, OPS.showText],
      [["F1", 10], [glyphs("c", () => 500)]],
      OPS,
      () => 0.001,
      metrics,
    );
    expect(metrics.get("F1")?.charSpacing).toBeUndefined();
    expect(metrics.get("F1")?.hScale).toBeUndefined();
  });
});

describe("boxes with real glyph widths", () => {
  // A line in a font whose digits are much wider than Helvetica's and whose letters are narrow:
  // the estimate, with nothing else to learn from, puts the value too far left.
  const widths = (ch: string): number => (/\d/.test(ch) ? 0.9 : ch === " " ? 0.25 : 0.4);
  const line = "Account number 12345678901234567890 and the rest of the line";
  const width = Array.from(line).reduce((s, ch) => s + widths(ch), 0) * 10;
  const items: RawItem[] = [
    {
      str: line,
      transform: [10, 0, 0, 10, 50, 700],
      width,
      height: 10,
      hasEOL: true,
      fontName: "F1",
    },
  ];
  const start = line.indexOf("1");
  const end = line.indexOf(" and");
  const trueStart = 50 + Array.from(line.slice(0, start)).reduce((s, c) => s + widths(c), 0) * 10;
  const trueEnd = 50 + Array.from(line.slice(0, end)).reduce((s, c) => s + widths(c), 0) * 10;

  it("covers the value exactly from the first to the last digit", () => {
    const metrics: FontMetrics = new Map([
      [
        "F1",
        {
          widths: new Map(Array.from(new Set(line), (ch) => [ch, widths(ch)])),
          charSpacing: 0,
          hScale: 1,
          seen: true,
        },
      ],
    ]);
    const { runs } = buildDocumentText([items], new Map(), metrics);
    const [r] = rectsForRanges(runs, [{ start, end }]);
    expect(r?.x0).toBeLessThanOrEqual(trueStart);
    expect(r?.x1).toBeGreaterThanOrEqual(trueEnd);
    // Padding of about one character, not a whole word more.
    expect(r?.x1).toBeLessThan(trueEnd + 12);
  });
});

describe("letter-spaced text", () => {
  const item = (str: string): { str: string } => ({ str });

  it("marks word gaps where the page draws a space", () => {
    const out = restoreWordGaps(
      [item("Ordinary text"), item("H o t l i n e + 3 4 6 1 2")],
      "Ordinary textHotline +34 612",
    );
    expect(out[1]?.str).toBe("H o t l i n e  + 3 4  6 1 2");
    expect(out[0]?.str).toBe("Ordinary text");
  });

  it("leaves an item alone when the drawn text does not contain it", () => {
    const items = [item("A b c d e")];
    expect(restoreWordGaps(items, "something else")).toEqual(items);
  });

  it("doubles the gap between two letter-spaced items", () => {
    const at = (str: string, x: number, width: number): RawItem => ({
      str,
      transform: [10, 0, 0, 10, x, 700],
      width,
      height: 10,
      hasEOL: false,
    });
    const { text } = buildDocumentText([
      [at("t o", 50, 12), at(" ", 62, 5), at("m a r i a", 67, 40), at("a l l", 112, 15)],
    ]);
    expect(text).toBe("t o  m a r i a  a l l");
  });
});

describe("form fields and annotations", () => {
  it("cover their whole area", () => {
    const field: RawItem = {
      str: "maria.example@example.org",
      transform: [18, 0, 0, 18, 180, 686],
      width: 240,
      height: 18,
      hasEOL: true,
      whole: true,
    };
    const { text, runs } = buildDocumentText([
      [
        { str: "Email", transform: [12, 0, 0, 12, 72, 700], width: 30, height: 12, hasEOL: true },
        field,
      ],
    ]);
    expect(text).toBe("Email\n\nmaria.example@example.org");
    const start = text.indexOf("example.org");
    expect(rectsForRanges(runs, [{ start, end: start + 11 }])).toEqual([
      { page: 0, x0: 179, y0: 685, x1: 421, y1: 705 },
    ]);
  });
});
