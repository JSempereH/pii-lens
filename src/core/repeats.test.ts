import { describe, expect, it } from "vitest";
import { addRepeats } from "./repeats";
import type { DetectorKind, EntityType, Span } from "./types";

const span = (
  text: string,
  value: string,
  type: EntityType,
  detector: DetectorKind = "model",
): Span => {
  const start = text.indexOf(value);
  return { start, end: start + value.length, type, detector, score: 0.9, status: "pending" };
};
const values = (text: string, spans: readonly Span[]): string[] =>
  addRepeats(text, spans).map((s) => text.slice(s.start, s.end));

describe("addRepeats", () => {
  it("finds a name again across a line break, in capitals and without accents", () => {
    const text = "Vino María García López. Firma: María\nGarcía López. MARIA GARCIA LOPEZ";
    expect(values(text, [span(text, "María García López", "PERSON")])).toEqual([
      "María García López",
      "María\nGarcía López",
      "MARIA GARCIA LOPEZ",
    ]);
  });

  it("completes a mention that was found only in part, as one finding", () => {
    const text = "Ana Ruiz Sanz. Ana Ruiz Sanz";
    const partial: Span = { ...span(text, "Ruiz", "PERSON"), start: 19, end: 23 };
    const out = addRepeats(text, [span(text, "Ana Ruiz Sanz", "PERSON"), partial]);
    expect(out.map((s) => [s.start, s.end])).toEqual([
      [0, 13],
      [15, 28],
    ]);
  });

  it("does not multiply common nouns that the model took for a person", () => {
    const text = "Der Patient kam. der Patient ging. Patientin, Patientin. le patient, le patient";
    const spans = [
      span(text, "Der Patient", "PERSON"),
      span(text, "Patientin", "PERSON"),
      span(text, "le patient", "PERSON"),
    ];
    expect(addRepeats(text, spans)).toEqual(spans);
  });

  it("needs whole words, one paragraph, and leaves dates and marked terms alone", () => {
    const text = "Ana Ruiz. Ana Ruizal. Ana\n\nRuiz. 3 May. 3 May. Foo Bar, Foo Bar";
    const spans = [
      span(text, "Ana Ruiz", "PERSON"),
      span(text, "3 May", "DATE"),
      span(text, "Foo Bar", "CUSTOM", "manual"),
    ];
    expect(addRepeats(text, spans)).toEqual(spans);
  });

  it("says where a repeat comes from", () => {
    const text = "ref AB-1234567, again ab-1234567";
    const found = { ...span(text, "AB-1234567", "ID_NUMBER", "rules"), ruleId: "id.keyword" };
    expect(addRepeats(text, [found])[1]).toMatchObject({
      ruleId: "repeat:id.keyword",
      detector: "rules",
      score: 0.855,
    });
  });
});
