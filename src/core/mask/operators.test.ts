import { DEFAULT_MASK_CONFIG, withStrategy } from "./config";
import { applyMask, asterisk, REDACT_BAR, valueKey } from "./operators";
import type { Span } from "../types";

const sp = (
  start: number,
  end: number,
  type: Span["type"],
  status: Span["status"] = "pending",
): Span => ({
  start,
  end,
  type,
  detector: "rules",
  score: 1,
  status,
});

describe("asterisk", () => {
  it("masks letters and digits and keeps separators", () => {
    expect(asterisk("ES91 2100", 0, "*")).toBe("**** ****");
  });

  it("keeps the last N characters", () => {
    expect(asterisk("4111 1111 1111 1111", 4, "*")).toBe("**** **** **** 1111");
  });

  it("supports X as the mask character", () => {
    expect(asterisk("12345678Z", 1, "X")).toBe("XXXXXXXXZ");
  });

  it("caps the revealed part at half of the characters", () => {
    expect(asterisk("abcd", 4, "*")).toBe("**cd");
    expect(asterisk("ab", 5, "*")).toBe("*b");
    expect(asterisk("a", 5, "*")).toBe("*");
  });

  it("treats negative and fractional input safely", () => {
    expect(asterisk("abcdef", -3, "*")).toBe("******");
    expect(asterisk("abcdef", 2.9, "*")).toBe("****ef");
  });
});

describe("valueKey", () => {
  it("ignores spacing and punctuation for structured types", () => {
    expect(valueKey("IBAN", "ES91 2100-0418")).toBe(valueKey("IBAN", "es9121000418"));
    expect(valueKey("PHONE", "+34 612 345 678")).toBe(valueKey("PHONE", "+34612345678"));
  });

  it("only folds case and whitespace for free text types", () => {
    expect(valueKey("PERSON", "Maria  Example")).toBe(valueKey("PERSON", "maria example"));
    expect(valueKey("PERSON", "ab-c")).not.toBe(valueKey("PERSON", "abc"));
  });
});

describe("applyMask", () => {
  const text = "Mail a@b.co and c@d.co, again a@b.co. Tel 612 345 678.";
  const spans = [sp(5, 11, "EMAIL"), sp(16, 22, "EMAIL"), sp(30, 36, "EMAIL"), sp(42, 53, "PHONE")];

  it("numbers tags per type and reuses the number for the same value", () => {
    const { output } = applyMask(text, spans, DEFAULT_MASK_CONFIG);
    expect(output).toBe("Mail [EMAIL_1] and [EMAIL_2], again [EMAIL_1]. Tel [PHONE_1].");
  });

  it("applies a strategy per entity type", () => {
    const config = withStrategy(DEFAULT_MASK_CONFIG, "PHONE", { kind: "redact" });
    const { output } = applyMask(text, spans, config);
    expect(output).toBe(`Mail [EMAIL_1] and [EMAIL_2], again [EMAIL_1]. Tel ${REDACT_BAR}.`);
  });

  it("redaction output does not depend on the hidden length", () => {
    const config = withStrategy(DEFAULT_MASK_CONFIG, "EMAIL", { kind: "redact" });
    const a = applyMask("a@b.co", [sp(0, 6, "EMAIL")], config).output;
    const b = applyMask("someone.long@example.org", [sp(0, 24, "EMAIL")], config).output;
    expect(a).toBe(b);
  });

  it("skips rejected spans", () => {
    const { output } = applyMask("a@b.co", [sp(0, 6, "EMAIL", "rejected")], DEFAULT_MASK_CONFIG);
    expect(output).toBe("a@b.co");
  });

  it("returns segments that reassemble both the original and the output", () => {
    const { segments, output } = applyMask(text, spans, DEFAULT_MASK_CONFIG);
    expect(segments.map((s) => s.original).join("")).toBe(text);
    expect(segments.map((s) => s.output).join("")).toBe(output);
    expect(segments.filter((s) => s.kind === "masked")).toHaveLength(4);
  });

  it("never leaks a masked original into the output", () => {
    const config = withStrategy(DEFAULT_MASK_CONFIG, "EMAIL", {
      kind: "asterisk",
      keepLast: 0,
      char: "*",
    });
    const { output } = applyMask(text, spans, config);
    expect(output).not.toContain("a@b.co");
    expect(output).not.toContain("c@d.co");
    expect(output).not.toContain("612");
  });

  it("handles empty input and no spans", () => {
    expect(applyMask("", [], DEFAULT_MASK_CONFIG).output).toBe("");
    expect(applyMask("plain", [], DEFAULT_MASK_CONFIG).output).toBe("plain");
  });

  it("ignores overlapping spans instead of corrupting the text", () => {
    const { output } = applyMask(
      "abcdefgh",
      [sp(0, 5, "EMAIL"), sp(3, 8, "PHONE")],
      DEFAULT_MASK_CONFIG,
    );
    expect(output).toBe("[EMAIL_1]fgh");
  });
});
