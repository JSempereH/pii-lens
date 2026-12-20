import { describe, expect, it } from "vitest";
import { buildAuditReport } from "./audit";
import { DEFAULT_MASK_CONFIG, withStrategy } from "./mask/config";
import { applyMask } from "./mask/operators";
import { RulesDetector } from "./rules";
import { SAMPLE_TEXT } from "./sample";
import { applyReview, reviewKey } from "./review";

const fallback = {
  start: 0,
  end: 1,
  type: "EMAIL",
  detector: "rules",
  score: 1,
  status: "pending",
} as const;

describe("audit report", () => {
  it("never contains the original values, nor substitutes", async () => {
    const spans = [...(await new RulesDetector().detect(SAMPLE_TEXT))];
    const config = withStrategy(DEFAULT_MASK_CONFIG, "EMAIL", { kind: "substitute" });
    const masked = applyMask(SAMPLE_TEXT, spans, config, { seed: "x" });
    const report = buildAuditReport({
      text: SAMPLE_TEXT,
      spans,
      config,
      segments: masked.segments,
      versions: { app: "9.9.9", rules: "1.2.3" },
      userTerms: 0,
      manualTerms: 0,
      substituteSeedUsed: true,
      now: new Date("2026-01-01T00:00:00Z"),
    });
    const json = JSON.stringify(report);
    for (const s of spans) {
      const value = SAMPLE_TEXT.slice(s.start, s.end);
      expect(json, value).not.toContain(value);
    }
    for (const seg of masked.segments) {
      if (seg.kind === "masked" && seg.output.includes("@")) expect(json).not.toContain(seg.output);
    }
    expect(report.schema).toBe("pii-lens.audit.v1");
    expect(report.generatedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  it("records decisions, groups equal values and counts ignored findings", async () => {
    const text = "Mail a@example.org, again A@example.org, and b@example.org.";
    const spans = [...(await new RulesDetector().detect(text))];
    const ignored = new Set([reviewKey(text, spans[2] ?? spans[0] ?? fallback)]);
    const reviewed = applyReview(text, spans, ignored);
    const masked = applyMask(text, reviewed, DEFAULT_MASK_CONFIG);
    const report = buildAuditReport({
      text,
      spans: reviewed,
      config: DEFAULT_MASK_CONFIG,
      segments: masked.segments,
      versions: { app: "1", rules: "1", model: "m@abc1234", extended: "g@1fcf13e" },
      userTerms: 2,
      manualTerms: 1,
      substituteSeedUsed: false,
    });
    const findings = report.findings as {
      valueGroup: number;
      status: string;
      operator: string;
    }[];
    expect(findings.map((f) => f.valueGroup)).toEqual([1, 1, 2]);
    expect(findings[2]).toMatchObject({ status: "rejected", operator: "none (ignored by user)" });
    expect(report.summary).toMatchObject({
      findings: 3,
      ignoredByUser: 1,
      distinctValues: 2,
      masked: 2,
    });
    expect(report.tool).toMatchObject({ model: "m@abc1234", extended: "g@1fcf13e" });
    expect(report.layers).toEqual({
      rules: true,
      model: true,
      extended: true,
      userTerms: 2,
      manualTerms: 1,
      allowlistEntries: 0,
      allowlistSuppressed: 0,
    });
  });
});
