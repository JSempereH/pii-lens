import { mergeSpans } from "./merge";
import type { DetectorKind, EntityType, Span } from "./types";

function span(
  start: number,
  end: number,
  type: EntityType,
  score = 1,
  detector: DetectorKind = "rules",
): Span {
  return { start, end, type, detector, score, status: "pending" };
}

describe("mergeSpans", () => {
  it("returns non-overlapping spans untouched and sorted", () => {
    const out = mergeSpans([span(10, 15, "EMAIL"), span(0, 5, "PHONE")]);
    expect(out.map((s) => [s.start, s.end, s.type])).toEqual([
      [0, 5, "PHONE"],
      [10, 15, "EMAIL"],
    ]);
  });

  it("keeps spans that only touch separate", () => {
    expect(mergeSpans([span(0, 5, "PHONE"), span(5, 9, "DATE")])).toHaveLength(2);
  });

  it("drops zero-length spans", () => {
    expect(mergeSpans([span(3, 3, "PHONE")])).toEqual([]);
  });

  it("lets a containing span win over a higher-scored contained span", () => {
    const [out] = mergeSpans([span(0, 30, "IBAN", 0.5), span(10, 24, "PHONE", 0.75)]);
    expect(out).toMatchObject({ start: 0, end: 30, type: "IBAN", score: 0.5 });
  });

  it("covers the union for a partial overlap, with the higher score as winner", () => {
    const [out, ...rest] = mergeSpans([span(0, 10, "PHONE", 0.7), span(6, 16, "DATE", 0.9)]);
    expect(rest).toEqual([]);
    expect(out).toMatchObject({ start: 0, end: 16, type: "DATE", score: 0.9 });
  });

  it("merges chains of overlaps into one cluster", () => {
    const out = mergeSpans([span(0, 5, "PHONE"), span(4, 9, "DATE"), span(8, 12, "IP")]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ start: 0, end: 12 });
  });

  it("breaks score ties by length, then by type precedence", () => {
    expect(mergeSpans([span(0, 4, "PHONE"), span(0, 8, "DATE")])[0]?.type).toBe("DATE");
    expect(mergeSpans([span(0, 8, "DATE"), span(0, 8, "IBAN")])[0]?.type).toBe("IBAN");
  });

  it("prefers higher layers (manual > user > rules > model) regardless of score", () => {
    const rules = span(0, 10, "PHONE", 1, "rules");
    const model = span(0, 10, "PERSON", 0.99, "model");
    expect(mergeSpans([model, rules])[0]?.detector).toBe("rules");
    const user = span(2, 6, "CUSTOM", 0.1, "user");
    const [out] = mergeSpans([rules, user]);
    expect(out).toMatchObject({ detector: "user", type: "CUSTOM", start: 0, end: 10 });
  });

  it("never leaves a flagged character uncovered", () => {
    const input = [span(0, 7, "PHONE", 0.7), span(5, 12, "DATE", 0.9), span(20, 25, "IP", 0.9)];
    const out = mergeSpans(input);
    for (const s of input) {
      for (let i = s.start; i < s.end; i++) {
        expect(out.some((o) => o.start <= i && i < o.end)).toBe(true);
      }
    }
  });
});
