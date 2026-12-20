import { describe, expect, it } from "vitest";
import { DEFAULT_MASK_CONFIG, withStrategy } from "./mask/config";
import { applyMask } from "./mask/operators";
import { mergeSpans } from "./merge";
import { applyReview, reviewKey } from "./review";
import { assessRisk } from "./risk";
import { RulesDetector } from "./rules";
import type { Span } from "./types";

async function assess(
  text: string,
  options: {
    ignore?: string[];
    config?: typeof DEFAULT_MASK_CONFIG;
    modelOn?: boolean;
    extra?: Span[];
  } = {},
) {
  const config = options.config ?? DEFAULT_MASK_CONFIG;
  const spans = mergeSpans([...(await new RulesDetector().detect(text)), ...(options.extra ?? [])]);
  const ignored = new Set(
    spans
      .filter((s) => options.ignore?.includes(text.slice(s.start, s.end)))
      .map((s) => reviewKey(text, s)),
  );
  const reviewed = applyReview(text, spans, ignored);
  const { segments } = applyMask(text, reviewed, config);
  return assessRisk({ spans: reviewed, config, segments, modelOn: options.modelOn ?? true });
}

const model = (start: number, end: number, type: Span["type"]): Span => ({
  start,
  end,
  type,
  detector: "model",
  score: 0.9,
  status: "pending",
});

describe("assessRisk", () => {
  it("is low when everything found is masked (and says so honestly when the model is off)", async () => {
    const r = await assess("Mail a@example.org or call +34 612 345 678", { modelOn: false });
    expect(r.level).toBe("low");
    expect(r.incomplete).toBe(true);
    expect(r.reasons.map((x) => x.code)).toContain("not-checked-names");
  });

  it("is high when a direct identifier was ignored", async () => {
    const r = await assess("Mail a@example.org please", { ignore: ["a@example.org"] });
    expect(r.level).toBe("high");
    expect(r.counts.directKept).toBe(1);
    expect(r.reasons[0]?.code).toBe("direct-kept");
  });

  it("is medium when quasi-identifiers combine (date + place) after being ignored", async () => {
    const text = "Born 1985-03-15 in Madrid";
    const r = await assess(text, {
      ignore: ["1985-03-15", "Madrid"],
      extra: [model(19, 25, "ADDRESS")],
    });
    expect(r.level).toBe("medium");
    expect(r.reasons.map((x) => x.code)).toContain("quasi-combination");
    expect(r.counts.quasiKept).toEqual(expect.arrayContaining(["DATE", "ADDRESS"]));
  });

  it("a single kept quasi-identifier is only informational", async () => {
    const r = await assess("Born 1985-03-15", { ignore: ["1985-03-15"] });
    expect(r.level).toBe("low");
    expect(r.reasons.map((x) => x.code)).toContain("quasi-single");
  });

  it("is medium when a direct identifier keeps its last characters", async () => {
    const config = withStrategy(DEFAULT_MASK_CONFIG, "CREDIT_CARD", {
      kind: "asterisk",
      keepLast: 4,
      char: "*",
    });
    const r = await assess("Card 4111 1111 1111 1111", { config });
    expect(r.level).toBe("medium");
    expect(r.counts.directPartial).toBe(1);
  });

  it("does not mistake substitutes or tags for leaks in the second scan", async () => {
    const config = withStrategy(DEFAULT_MASK_CONFIG, "IBAN", { kind: "substitute" });
    const r = await assess("Pay ES91 2100 0418 4502 0005 1332 or mail a@example.org", { config });
    expect(r.counts.rescanHits).toBe(0);
    expect(r.level).toBe("low");
    expect(r.reasons.map((x) => x.code)).toContain("substitutes");
  });

  it("the second scan does not double count what the user chose to keep", async () => {
    const r = await assess("Keep a@example.org and hide b@example.org", {
      ignore: ["a@example.org"],
    });
    expect(r.counts.rescanHits).toBe(0);
    expect(r.counts.directKept).toBe(1);
  });

  it("the second scan catches an identifier that survives masking", () => {
    // Simulate a masking bug: an email left in the output inside a segment marked as plain text.
    const spans: Span[] = [];
    const segments = [
      { kind: "text" as const, original: "x b@example.org", output: "x b@example.org" },
    ];
    const r = assessRisk({ spans, config: DEFAULT_MASK_CONFIG, segments, modelOn: true });
    expect(r.counts.rescanHits).toBe(1);
    expect(r.level).toBe("high");
  });

  it("always reports a level and never a number", async () => {
    const r = await assess("nothing here");
    expect(["low", "medium", "high"]).toContain(r.level);
    expect(typeof r.level).toBe("string");
  });
});
