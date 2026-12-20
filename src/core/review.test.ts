import { describe, expect, it } from "vitest";
import { applyMask } from "./mask/operators";
import { DEFAULT_MASK_CONFIG } from "./mask/config";
import { applyReview, reviewKey } from "./review";
import { parseTerms, TermsDetector } from "./terms";
import type { Span } from "./types";

const span = (start: number, end: number, type: Span["type"] = "ADDRESS"): Span => ({
  start,
  end,
  type,
  detector: "model",
  score: 0.9,
  status: "pending",
});

describe("review", () => {
  const text = "Madrid is big. I love madrid. Paris too.";
  const spans = [span(0, 6), span(22, 28), span(30, 35)];
  const first = span(0, 6);

  it("ignores every occurrence of a value, case insensitively", () => {
    const ignored = new Set([reviewKey(text, first)]);
    const out = applyReview(text, spans, ignored);
    expect(out.map((s) => s.status)).toEqual(["rejected", "rejected", "pending"]);
  });

  it("does not ignore the same text of another type", () => {
    const ignored = new Set([reviewKey(text, first)]);
    const other = [{ ...span(0, 6), type: "PERSON" as const }];
    expect(applyReview(text, other, ignored)[0]?.status).toBe("pending");
  });

  it("an ignored value is not masked and does not take a tag number", () => {
    const ignored = new Set([reviewKey(text, first)]);
    const out = applyMask(text, applyReview(text, spans, ignored), DEFAULT_MASK_CONFIG);
    expect(out.output).toBe("Madrid is big. I love madrid. [ADDRESS_1] too.");
  });

  it("returns a copy when nothing is ignored", () => {
    expect(applyReview(text, spans, new Set())).toEqual(spans);
  });
});

describe("terms", () => {
  it("parses one term per line, dropping blanks, short entries and duplicates", () => {
    const t = parseTerms("Falcon\n\n  falcon \nX\nProject Blue", "CUSTOM");
    expect(t.map((x) => x.text)).toEqual(["Falcon", "Project Blue"]);
  });

  it("finds all occurrences as whole words, case insensitively", async () => {
    const d = new TermsDetector("user", parseTerms("Falcon", "CUSTOM"));
    const text = "Falcon, falcon and FALCON but not Falconry or myFalcon.";
    const spans = await d.detect(text);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(["Falcon", "falcon", "FALCON"]);
    expect(spans.every((s) => s.detector === "user" && s.score === 1)).toBe(true);
  });

  it("escapes regex characters in terms", async () => {
    const d = new TermsDetector("user", parseTerms("a+b (x)\n.*", "CUSTOM"));
    const spans = await d.detect("see a+b (x) and also .* here, plus aab");
    expect(spans).toHaveLength(2);
  });

  it("marks manual terms with the manual status", async () => {
    const d = new TermsDetector("manual", [{ text: "Falcon", type: "CUSTOM" }]);
    expect((await d.detect("Falcon"))[0]).toMatchObject({ detector: "manual", status: "manual" });
  });

  it("handles accented and non-latin terms and survives hostile input", async () => {
    const d = new TermsDetector("user", parseTerms("José\nИван", "PERSON"));
    expect(await d.detect("José e Иван, JOSÉ")).toHaveLength(3);
    const t0 = performance.now();
    await new TermsDetector("user", parseTerms("a".repeat(500), "CUSTOM")).detect(
      "a".repeat(50_000),
    );
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
