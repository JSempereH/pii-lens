import { describe, expect, it } from "vitest";
import { isPunctuationWord, pretokenize } from "./pretokenize";

const texts = (s: string): string[] => pretokenize(s).map((w) => s.slice(w.start, w.end));

describe("pretokenize", () => {
  it("splits on whitespace and isolates punctuation", () => {
    expect(texts("Hola, me llamo Ana.")).toEqual(["Hola", ",", "me", "llamo", "Ana", "."]);
  });

  it("returns exact UTF-16 offsets", () => {
    const s = "  Ana  Ruiz ";
    expect(pretokenize(s)).toEqual([
      { start: 2, end: 5 },
      { start: 7, end: 11 },
    ]);
  });

  it("keeps accented and non-Latin letters inside words", () => {
    expect(texts("José Müller Łukasz Иван")).toEqual(["José", "Müller", "Łukasz", "Иван"]);
  });

  it("splits every CJK ideograph into its own word", () => {
    expect(texts("我叫李明")).toEqual(["我", "叫", "李", "明"]);
  });

  it("offsets stay correct after astral characters (surrogate pairs)", () => {
    const s = "😀 Ana";
    const [first, second] = pretokenize(s);
    expect(s.slice(first?.start, first?.end)).toBe("😀");
    expect(first).toEqual({ start: 0, end: 2 });
    expect(s.slice(second?.start, second?.end)).toBe("Ana");
  });

  it("treats NBSP, tabs, newlines and control characters as separators", () => {
    expect(texts("a b\tc\nd\u0000e​f")).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("handles empty and whitespace-only input", () => {
    expect(pretokenize("")).toEqual([]);
    expect(pretokenize(" \n\t ")).toEqual([]);
  });

  it("covers every non-separator character exactly once", () => {
    const s = "Mr. O'Neil (ACME-Corp), 12/03/1990 -> ok!";
    const covered = pretokenize(s).reduce((n, w) => n + (w.end - w.start), 0);
    expect(covered).toBe(s.replace(/\s/g, "").length);
  });

  it("recognises punctuation-only words", () => {
    expect(isPunctuationWord(".")).toBe(true);
    expect(isPunctuationWord("€")).toBe(true);
    expect(isPunctuationWord("a.")).toBe(false);
    expect(isPunctuationWord("")).toBe(false);
  });
});
