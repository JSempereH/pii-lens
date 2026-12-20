import { describe, expect, it } from "vitest";
import { applyAllowlist, parseAllowlist } from "./allowlist";
import type { Span } from "./types";

const span = (start: number, end: number, detector: Span["detector"]): Span => ({
  start,
  end,
  type: "PHONE",
  detector,
  score: 0.8,
  status: "pending",
});

describe("allowlist", () => {
  const text = "Call +34 900 000 000 or 612 345 678";
  const spans = [span(5, 20, "rules"), span(24, 35, "rules")];

  it("silences an exact value, ignoring case", () => {
    const { entries } = parseAllowlist("+34 900 000 000");
    expect(applyAllowlist(text, spans, entries)).toEqual([spans[1]]);
  });
  it("supports whole-value regular expressions", () => {
    const { entries } = parseAllowlist("/\\+34 900.*/");
    expect(applyAllowlist(text, spans, entries)).toEqual([spans[1]]);
  });
  it("never silences manual or user spans", () => {
    const { entries } = parseAllowlist("+34 900 000 000");
    const kept = [span(5, 20, "manual"), span(5, 20, "user")];
    expect(applyAllowlist(text, kept, entries)).toHaveLength(2);
  });
  it("reports bad patterns instead of throwing", () => {
    const parsed = parseAllowlist("/(/\nfine");
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.errors).toHaveLength(1);
  });
  it("does nothing when empty", () => {
    expect(applyAllowlist(text, spans, [])).toEqual(spans);
  });
});
