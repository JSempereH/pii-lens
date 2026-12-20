import { describe, expect, it } from "vitest";
import { buildDocumentText, rectsForRanges, type RawItem } from "./geometry";
import { familyOf, glyphWidth, learnWidths, priorWidth, type FontSample } from "./widths";

const WORDS = [
  "hello world",
  "mixed Case Text",
  "numbers 1234567890",
  "quick brown fox",
  "jumps over lazy dog",
  "email a@b.org",
  "Iban ES91 2100 0418",
  "wide mmm and iii narrow",
];

/** Samples from a font whose letter widths are given by `em`. */
function samples(em: (ch: string) => number, stretch = 0): FontSample[] {
  return WORDS.map((str, i) => ({
    str,
    em:
      Array.from(str).reduce((s, ch) => s + em(ch), 0) +
      (str.split(" ").length - 1) * stretch * (i % 3),
  }));
}

describe("learnWidths", () => {
  it("recovers (nearly) equal widths for a monospaced font", () => {
    const font = learnWidths(
      samples(() => 0.6),
      "monospace",
    );
    // A Helvetica guess would make "m" four times as wide as "i". Learned, they are alike.
    const ratio = (font.widths.get("m") ?? 0) / (font.widths.get("i") ?? 1);
    expect(ratio).toBeGreaterThan(0.8);
    expect(ratio).toBeLessThan(1.25);
    for (const ch of "hello") expect(font.widths.get(ch) ?? 0).toBeGreaterThan(0.5);
    for (const ch of "hello") expect(font.widths.get(ch) ?? 9).toBeLessThan(0.75);
  });

  it("recovers the proportions of a proportional font", () => {
    const font = learnWidths(samples((ch) => glyphWidth(ch) / 1000));
    expect(font.widths.get("m") ?? 0).toBeGreaterThan(2 * (font.widths.get("i") ?? 1));
  });

  it("needs a minimum amount of data and otherwise returns nothing", () => {
    expect(learnWidths(samples(() => 0.5).slice(0, 2)).widths.size).toBe(0);
  });

  it("keeps a rarely seen character near the family guess instead of an absurd width", () => {
    // 'j' appears once, in a line whose total is explained by the other letters.
    const font = learnWidths(samples((ch) => glyphWidth(ch) / 1000));
    const guess = priorWidth("j", "sans-serif");
    const j = font.widths.get("j") ?? 0;
    expect(j).toBeGreaterThanOrEqual((guess * font.kappa) / 1.7);
    expect(j).toBeLessThanOrEqual(guess * font.kappa * 1.7);
  });

  it("ignores a sample that is nothing like the others (a gap pdf.js merged into an item)", () => {
    // A proportional font with only a few lines, plus one item 30 times wider than its text.
    const good = samples((ch) => glyphWidth(ch) / 1000).slice(0, 4);
    const font = learnWidths([...good, { str: "x y", em: 25 }]);
    const helvetica = (s: string): number =>
      Array.from(s).reduce((t, ch) => t + glyphWidth(ch) / 1000, 0);
    const predicted = (s: string): number =>
      Array.from(s).reduce((t, ch) => t + (font.widths.get(ch) ?? 0), 0);
    for (const s of good) expect(predicted(s.str) / helvetica(s.str)).toBeCloseTo(1, 1);
  });

  it("drops samples that are far from the fit", () => {
    const good = samples(() => 0.6);
    const poisoned = [...good, { str: "hello world", em: 40 }];
    const font = learnWidths(poisoned, "monospace");
    expect(font.widths.get("h") ?? 0).toBeLessThan(0.75);
  });
});

describe("font family", () => {
  it("is read from the CSS family pdf.js reports", () => {
    expect(familyOf("monospace")).toBe("monospace");
    expect(familyOf("serif")).toBe("serif");
    expect(familyOf("sans-serif")).toBe("sans-serif");
    expect(familyOf(undefined)).toBe("sans-serif");
    expect(priorWidth("a", "monospace")).toBe(priorWidth("W", "monospace"));
    expect(priorWidth("a", "serif")).toBeLessThan(priorWidth("a", "sans-serif") + 0.1);
  });

  it("treats an accented letter as its base letter", () => {
    expect(glyphWidth("é")).toBe(glyphWidth("e"));
    expect(glyphWidth("ñ")).toBe(glyphWidth("n"));
  });
});

describe("boxes use the widths learned from the document", () => {
  // A monospaced line: every character is 6 units wide. A Helvetica guess would put the
  // digits (wider than most letters there) in the wrong place.
  const line = (str: string, y: number): RawItem => ({
    str,
    transform: [10, 0, 0, 10, 50, y],
    width: str.length * 6,
    height: 10,
    hasEOL: true,
    fontName: "mono",
    fontFamily: "monospace",
  });
  const items = [
    line("Call me on 612345678 now", 700),
    line("Mail to iiii@llll.org today", 680),
    line("Other text in this font", 660),
    line("More text mmmm WWWW", 640),
  ];

  it("places a range exactly where equal-width characters put it", () => {
    const { text, runs } = buildDocumentText([items]);
    const start = text.indexOf("612345678");
    const [rect] = rectsForRanges(runs, [{ start, end: start + 9 }]);
    const x0 = 50 + 11 * 6;
    const x1 = 50 + 20 * 6;
    expect(rect?.x0 ?? 0).toBeLessThanOrEqual(x0 + 0.5);
    expect(rect?.x1 ?? 0).toBeGreaterThanOrEqual(x1 - 0.5);
    // Padding is one average character, not a whole extra word.
    expect(rect?.x0 ?? 0).toBeGreaterThan(x0 - 8);
  });
});

describe("learned positions", () => {
  it("are not skewed by a whitespace item that bridges two columns", () => {
    // Four lines in one font, then the item pdf.js inserts between two columns: a single space
    // as wide as the gap. Before the fix, it shrank every letter and shifted the box of the email.
    const line = (str: string, y: number, x = 72): RawItem => ({
      str,
      transform: [12, 0, 0, 12, x, y],
      width: (12 * Array.from(str).reduce((t, ch) => t + glyphWidth(ch), 0)) / 1000,
      height: 12,
      hasEOL: false,
      fontName: "F1",
      fontFamily: "sans-serif",
    });
    const items = [
      line("IBAN ES91 2100 0418 4502 0005 1332 (main)", 720),
      line("Mail: maria.example@example.org", 690),
      line("Left column: j.doe@example.net", 640),
      { ...line(" ", 640, 244), width: 95.7 },
      line("Right column +34 612 345 678", 640, 340),
    ];
    const { text, runs } = buildDocumentText([items]);
    const start = text.indexOf("maria");
    const run = runs.find((r) => r.start <= start && r.end > start);
    const at = (run?.fractions?.[start - run.start] ?? 0) * (run?.width ?? 0);
    // "Mail: " in Helvetica 12 pt is 28.7 pt wide.
    expect(at).toBeCloseTo(28.7, 0);
  });
});
