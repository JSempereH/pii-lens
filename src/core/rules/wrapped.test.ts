import { describe, expect, it } from "vitest";
import { mergeSpans } from "../merge";
import { findRuleSpans } from "./engine";
import { collapseLetterSpacing, findWrappedSpans, joinLines, LayoutRulesDetector } from "./wrapped";

/** The merged spans as the text they cover. */
async function covered(text: string): Promise<string[]> {
  const spans = await new LayoutRulesDetector().detect(text);
  return spans.map((s) => text.slice(s.start, s.end));
}

describe("values broken over two lines of a page", () => {
  it("joins lines and maps every character back", () => {
    const { text, map } = joinLines("ab\ncd e\n f");
    expect(text).toBe("abcd e\n f");
    expect(map.map((i) => "ab\ncd e\n f"[i]).join("")).toBe(text);
  });

  it.each([
    [
      "an email broken inside the local part",
      "write to maria.e\nxample@example.org now",
      "maria.e\nxample@example.org",
    ],
    ["an email broken inside the domain", "copy to j.doe@exampl\ne.net and", "j.doe@exampl\ne.net"],
    ["a phone number broken at a space", "call +34\n612 345 678 today", "+34\n612 345 678"],
    ["an ID number broken inside", "document 123\n45678Z was", "123\n45678Z"],
    ["an IP address broken inside", "from 2\n03.0.113.42 during", "2\n03.0.113.42"],
  ])("finds %s", async (_label, text, value) => {
    expect(await covered(text)).toContain(value);
  });

  it("finds nothing new in text without line breaks", () => {
    expect(findWrappedSpans("write to maria@example.org")).toEqual([]);
  });

  it("does not change what the plain rules find on one line", async () => {
    const text = "Mail maria@example.org or call +34 612 345 678.\nThe end.";
    const plain = mergeSpans(findRuleSpans(text)).map((s) => text.slice(s.start, s.end));
    expect(await covered(text)).toEqual(plain);
  });

  it("finds values in letter-spaced text whose words are further apart than its letters", async () => {
    const text =
      "W r i t e  t o  m a r i a . e x a m p l e @ e x a m p l e . o r g  o r  c a l l  + 3 4  6 1 2  3 4 5  6 7 8";
    const found = await covered(text);
    expect(found).toContain("m a r i a . e x a m p l e @ e x a m p l e . o r g");
    expect(found.some((f) => f.includes("6 1 2  3 4 5  6 7 8"))).toBe(true);
  });

  it("collapses only runs of single characters", () => {
    expect(collapseLetterSpacing("a b c").map).toEqual([]);
    expect(collapseLetterSpacing("so a b c d  e f g h end").text).toBe("so abcd efgh end");
  });

  it("leaves two numbers on separate lines of a table apart when the joint is no value", async () => {
    expect(await covered("Total\n2023\n2024\n")).toEqual([]);
  });
});

describe("values in narrow table cells", () => {
  const cells =
    "Email maria.exam\nple@exampl\ne.org\nPhone +34 612 34\n5 678\nServer 203.0.113.4\n2\nCopy j.doe@exam\nple.net\nNote Nothing pers\nonal here.";

  it("finds a value whose last line is followed by the next label", async () => {
    expect(await covered(cells)).toContain("203.0.113.4\n2");
  });

  it("does not swallow the label on the line after a value", async () => {
    const found = await covered(cells);
    expect(found).toContain("maria.exam\nple@exampl\ne.org");
    expect(found).toContain("j.doe@exam\nple.net");
    expect(found.join("|")).not.toMatch(/Phone|Note/);
  });
});
