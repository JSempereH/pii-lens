import { describe, expect, it } from "vitest";
import { mergeSpans } from "../merge";
import { applyContext, fold, hasContext } from "./context";
import { findRuleSpans } from "./engine";
import { LOCALES } from "./types";
import { rulesFor, RULES } from "./all";

const found = (text: string) =>
  mergeSpans(findRuleSpans(text)).map(
    (s) => [s.type, text.slice(s.start, s.end), s.score] as const,
  );

describe("context words", () => {
  it("folds case and accents", () => {
    expect(fold("Teléfono")).toBe("telefono");
  });
  it("finds a word inside the window, whole words only", () => {
    const spec = { words: ["tel"], before: 10 };
    expect(hasContext("Tel: 612", 5, 8, spec)).toBe(true);
    expect(hasContext("Hotel 612", 6, 9, spec)).toBe(false);
    expect(hasContext("tel                 612", 20, 23, spec)).toBe(false);
  });
  it("boosts but never reaches certainty, and can require the word", () => {
    const spec = { words: ["x"], boost: 0.5 };
    expect(applyContext(0.7, true, spec, false)).toBe(0.99);
    expect(applyContext(1, true, spec, false)).toBe(1);
    expect(applyContext(0.7, false, spec, false)).toBe(0.7);
    expect(applyContext(0.7, false, spec, true)).toBeNull();
  });
});

describe("rules that use context", () => {
  it("flags a loose digit string only after a phone word", () => {
    expect(found("Teléfono: 4155550123 gracias")).toEqual([["PHONE", "4155550123", 0.85]]);
    expect(found("Order number 4155550123 shipped")).toEqual([]);
  });
  it("raises a Spanish number's score near a phone word", () => {
    const [plain] = found("El número 612 345 678 es largo");
    const [withWord] = found("Mi teléfono es 612 345 678");
    expect(withWord?.[2]).toBeGreaterThan(plain?.[2] ?? 1);
  });
  it("flags an identifier introduced by its name", () => {
    expect(found("Passport no. X1234567 issued")[0]?.slice(0, 2)).toEqual([
      "ID_NUMBER",
      "X1234567",
    ]);
    expect(found("Ausweis: L01X00T47")[0]?.[1]).toBe("L01X00T47");
    expect(found("the passport photo was blurry")).toEqual([]);
  });
});

describe("French rules", () => {
  it("finds French dates and phone numbers", () => {
    expect(found("Né le 16 août 1978 à Lyon")).toEqual([["DATE", "16 août 1978", 0.9]]);
    expect(found("le 1er mars 1990")[0]?.[1]).toBe("1er mars 1990");
    expect(found("appeler le 06 11 38 69 49.")[0]?.[1]).toBe("06 11 38 69 49");
  });
  it("does not read the planet or an unrelated number", () => {
    expect(found("Mars est rouge")).toEqual([]);
  });
});

describe("rule registry", () => {
  it("builds locale packs from declarative metadata", () => {
    const fr = rulesFor(["fr"]).map((r) => r.id);
    expect(fr).toContain("phone.fr-national");
    expect(fr).not.toContain("id.es-dni");
    expect(fr).toContain("email.basic");
    expect(rulesFor([...LOCALES]).length).toBe(RULES.length);
  });
});
