import { describe, expect, it } from "vitest";
import { DEFAULT_MASK_CONFIG, applyAll, withStrategy } from "./config";
import { buildMapping, mappingFile, restore } from "./mapping";
import { applyMask } from "./operators";
import type { Span } from "../types";

const span = (start: number, end: number, type: Span["type"]): Span => ({
  start,
  end,
  type,
  detector: "rules",
  score: 1,
  status: "pending",
});

const TEXT = "Ana Ruiz wrote to ana@example.org. Later ana ruiz called.";
const SPANS = [span(0, 8, "PERSON"), span(18, 33, "EMAIL"), span(41, 49, "PERSON")];

describe("reversible mapping", () => {
  it("round-trips tags: masked text, restored, gives back the original values", () => {
    const masked = applyMask(TEXT, SPANS, DEFAULT_MASK_CONFIG);
    const mapping = buildMapping(masked.segments, DEFAULT_MASK_CONFIG);
    expect(mapping.map((m) => m.placeholder)).toEqual(["[PERSON_1]", "[EMAIL_1]"]);
    const back = restore(masked.output, mapping);
    // The second spelling shares the first tag, so it comes back as the first spelling.
    expect(back.text).toBe("Ana Ruiz wrote to ana@example.org. Later Ana Ruiz called.");
    expect(back.restored).toBe(3);
    expect(back.unknown).toEqual([]);
  });

  it("restores placeholders inside a changed text, and reports the ones it does not know", () => {
    const masked = applyMask(TEXT, SPANS, DEFAULT_MASK_CONFIG);
    const mapping = buildMapping(masked.segments, DEFAULT_MASK_CONFIG);
    const reply = "Dear [PERSON_1]'s team: [EMAIL_1], [PERSON_2] and [PERSON_10] too.";
    const back = restore(reply, mapping);
    expect(back.text).toContain("Dear Ana Ruiz's team: ana@example.org,");
    expect(back.unknown).toEqual(["[PERSON_2]", "[PERSON_10]"]);
  });

  it("does not put restored text through a second replacement", () => {
    const mapping = [
      { placeholder: "[PERSON_1]", original: "[EMAIL_1]", type: "PERSON" as const },
      { placeholder: "[EMAIL_1]", original: "x", type: "EMAIL" as const },
    ];
    expect(restore("[PERSON_1]", mapping).text).toBe("[EMAIL_1]");
  });

  it("restores substitutes only as whole words", () => {
    const masked = applyMask(TEXT, SPANS, applyAll("substitute"), { seed: "t" });
    const mapping = buildMapping(masked.segments, applyAll("substitute"));
    const fake = mapping.find((m) => m.type === "PERSON")?.placeholder ?? "";
    expect(fake).not.toBe("");
    const back = restore(`${fake} and Xx${fake}`, mapping);
    expect(back.text).toBe(`Ana Ruiz and Xx${fake}`);
  });

  it("leaves out types that cannot be reversed", () => {
    const config = withStrategy(DEFAULT_MASK_CONFIG, "EMAIL", { kind: "redact" });
    const masked = applyMask(TEXT, SPANS, config);
    const mapping = buildMapping(masked.segments, config);
    expect(mapping.map((m) => m.type)).toEqual(["PERSON"]);
    expect(buildMapping(masked.segments, applyAll("asterisk"))).toEqual([]);
  });

  it("labels the download as containing the original data", () => {
    const masked = applyMask(TEXT, SPANS, DEFAULT_MASK_CONFIG);
    const file = mappingFile(buildMapping(masked.segments, DEFAULT_MASK_CONFIG));
    expect((JSON.parse(file) as { warning: string }).warning).toMatch(/ORIGINAL personal data/);
    expect(restore("anything", []).restored).toBe(0);
  });
});
