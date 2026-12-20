import { describe, expect, it } from "vitest";
import { applyMask } from "./mask/operators";
import { DEFAULT_MASK_CONFIG } from "./mask/config";
import { previewWindow } from "./preview";
import { RulesDetector } from "./rules";
import { mergeSpans } from "./merge";

const LINE = "Contact ana.ruiz@example.org or +34 612 345 678 today.\n";

async function prepare(repeat: number) {
  const text = LINE.repeat(repeat);
  const spans = mergeSpans(await new RulesDetector().detect(text));
  const masked = applyMask(text, spans, DEFAULT_MASK_CONFIG, { seed: "t" });
  return { text, spans, segments: masked.segments };
}

describe("previewWindow", () => {
  it("returns everything when the text fits", async () => {
    const p = await prepare(3);
    const w = previewWindow(p.text, p.spans, p.segments, 10_000);
    expect(w.shown).toBe(w.total);
    expect(w.text).toBe(p.text);
    expect(w.segments).toBe(p.segments);
  });

  it("cuts a long text and keeps the original and the masked side in step", async () => {
    const p = await prepare(2000);
    const w = previewWindow(p.text, p.spans, p.segments, 5000);
    expect(w.shown).toBeGreaterThanOrEqual(5000);
    expect(w.shown).toBeLessThan(5100);
    expect(w.text.length).toBe(w.shown);
    const covered = w.segments.reduce((n, s) => n + s.original.length, 0);
    expect(covered).toBe(w.shown);
    expect(w.segments.map((s) => s.original).join("")).toBe(w.text);
    expect(w.spans.every((s) => s.end <= w.shown)).toBe(true);
  });

  it("never cuts inside a finding", async () => {
    const p = await prepare(50);
    const email = p.spans.find((s) => s.type === "EMAIL");
    expect(email).toBeDefined();
    if (!email) return;
    const inside = email.start + 4;
    const w = previewWindow(p.text, p.spans, p.segments, inside);
    expect(w.shown).toBe(email.end);
    expect(w.segments.at(-1)?.kind).toBe("masked");
    expect(w.segments.map((s) => s.original).join("")).toBe(w.text);
  });
});
