import { describe, expect, it, vi } from "vitest";
import { mergeSpans } from "../merge";
import { RulesDetector } from "../rules";
import { EXTENDED_LABELS, EXTENDED_THRESHOLD, ExtendedDetector, toSpans } from "./extended";

describe("extended detection (desktop)", () => {
  const text = "Write to Ana Pérez 😀 at calle Mayor 12, Madrid.";

  it("maps the model's labels to our types and keeps its UTF-16 offsets", () => {
    const start = text.indexOf("calle");
    const spans = toSpans(text, [
      { start: 9, end: 18, label: "person", score: 0.99 },
      { start, end: start + "calle Mayor 12".length, label: "address", score: 0.97 },
    ]);
    expect(spans.map((s) => [text.slice(s.start, s.end), s.type, s.detector])).toEqual([
      ["Ana Pérez", "PERSON", "model"],
      ["calle Mayor 12", "ADDRESS", "model"],
    ]);
  });

  it("does not take the label of the next form field for part of a name", () => {
    const form = "Ana Ruiz\nDomicilio: calle Mayor";
    const spans = toSpans(form, [{ start: 0, end: 18, label: "person", score: 0.9 }]);
    expect(spans.map((s) => form.slice(s.start, s.end))).toEqual(["Ana Ruiz"]);
  });

  it("drops labels it was not asked for and ranges outside the text", () => {
    expect(
      toSpans("short", [
        { start: 0, end: 5, label: "medication", score: 0.9 },
        { start: 2, end: 9, label: "person", score: 0.9 },
        { start: 3, end: 3, label: "person", score: 0.9 },
      ]),
    ).toEqual([]);
  });

  it("asks the native side for every label at the measured threshold", async () => {
    const call = vi.fn().mockResolvedValue([{ start: 9, end: 18, label: "person", score: 0.9 }]);
    const spans = await new ExtendedDetector(call).detect(text);
    expect(call).toHaveBeenCalledWith(text, Object.keys(EXTENDED_LABELS), EXTENDED_THRESHOLD);
    expect(spans).toHaveLength(1);
  });

  it("does not call the native side for empty text", async () => {
    const call = vi.fn();
    expect(await new ExtendedDetector(call).detect("  \n")).toEqual([]);
    expect(call).not.toHaveBeenCalled();
  });

  it("joins the other layers by the usual merge policy", async () => {
    const t = "Mail ana@example.org now";
    const rules = await new RulesDetector().detect(t);
    const model = toSpans(t, [{ start: 5, end: 8, label: "person", score: 0.8 }]);
    const merged = mergeSpans([...rules, ...model]);
    // The rule's email wins the overlap and covers the union.
    expect(merged.map((s) => [t.slice(s.start, s.end), s.type])).toEqual([
      ["ana@example.org", "EMAIL"],
    ]);
  });
});

describe("extended detection matches what was measured", () => {
  it("asks for the same labels, in the same order, as the evaluation and the Rust parity test", async () => {
    // The order matters: the labels form the model's prompt.
    const { readFileSync } = await import("node:fs");
    const fixture = JSON.parse(
      readFileSync("desktop/gliner/tests/fixtures/parity.json", "utf8"),
    ) as { labels: string[]; threshold: number };
    expect(Object.keys(EXTENDED_LABELS)).toEqual(fixture.labels);
    expect(EXTENDED_THRESHOLD).toBe(fixture.threshold);
  });
});
