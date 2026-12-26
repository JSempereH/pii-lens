import { describe, expect, it } from "vitest";
import { buildCandidates, measureCandidates } from "./candidates";
import type { PdfLayout } from "./documents";
import { reviewKey } from "./review";
import type { Span } from "./types";

const text = "Ana Ruiz, a@b.co.\n\nana ruiz, Madrid";
const s = (start: number, end: number, type: Span["type"], over: Partial<Span> = {}): Span => ({
  start,
  end,
  type,
  detector: "model",
  score: 0.6,
  status: "pending",
  ...over,
});
const ana = s(0, 8, "PERSON");
const mail = s(10, 16, "EMAIL", { score: 0.97, detector: "rules" });
const again = s(19, 27, "PERSON", { score: 0.8 });
const city = s(29, 35, "ADDRESS");

describe("buildCandidates", () => {
  it("groups the mentions of a value and keeps document order", () => {
    const out = buildCandidates(text, [ana, mail, again, city], new Set());
    expect(out.map((c) => [c.value, c.mentions.length, c.score, c.status])).toEqual([
      ["Ana Ruiz", 2, 0.8, "pending"],
      ["a@b.co", 1, 0.97, "pending"],
      ["Madrid", 1, 0.6, "pending"],
    ]);
  });

  it("tells confirmed, left visible, partly visible and added by hand apart", () => {
    const rejected = { status: "rejected" } as const;
    const out = buildCandidates(
      text,
      [ana, { ...mail, ...rejected }, { ...again, ...rejected }, { ...city, detector: "manual" }],
      new Set([reviewKey(text, ana)]),
    );
    expect(out.map((c) => [c.status, c.exposed])).toEqual([
      ["masked", 1],
      ["visible", 0],
      ["masked", 0],
    ]);
    expect(measureCandidates(out)).toEqual({
      terms: 3,
      mentions: 4,
      pending: 0,
      masked: 2,
      visible: 1,
      byType: [
        ["PERSON", 1],
        ["EMAIL", 1],
        ["ADDRESS", 1],
      ],
    });
  });

  it("knows the pages of each mention, from text and from OCR", () => {
    const run = (page: number, start: number, end: number) => ({
      page,
      start,
      end,
      str: text.slice(start, end),
      x: 0,
      y: 0,
      dx: 1,
      dy: 0,
      width: 10,
      height: 10,
    });
    const layout: PdfLayout = {
      bytes: new Uint8Array(),
      runs: [run(0, 0, 17)],
      ocrPages: [
        {
          page: 2,
          transform: [1, 0, 0, -1, 0, 0],
          words: [{ text: "x", box: [0, 0, 1, 1], confidence: 9, line: 0, start: 19, end: 35 }],
        },
      ],
    };
    const out = buildCandidates(text, [ana, mail, again, city], new Set(), layout);
    expect(out.map((c) => c.pages)).toEqual([[1, 3], [1], [3]]);
  });
});
