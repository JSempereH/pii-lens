import { describe, expect, it } from "vitest";
import { explainSpan } from "./explain";
import { RULES_VERSION } from "./version";
import { RulesDetector } from "./rules";

function requireValue<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("expected a value");
  return v;
}

describe("explainSpan", () => {
  it("names the rule and says what it checks", async () => {
    const [span] = await new RulesDetector().detect("write to maria.example@example.org now");
    expect(span).toBeDefined();
    const why = explainSpan(requireValue(span));
    expect(why.source).toBe("Rule email.basic");
    expect(why.detail).toMatch(/email address/i);
    expect(RULES_VERSION).toBeTruthy();
    // Prefixed rules keep the explanation of the rule and say how it was applied.
    const wrapped = explainSpan({
      start: 0,
      end: 1,
      type: "EMAIL",
      detector: "rules",
      score: 0.9,
      status: "pending",
      ruleId: "wrapped.joined:email.basic",
    });
    expect(wrapped.detail).toMatch(/email address.*joining a word broken over two lines/);
  });

  it("has a description for every rule the engine can produce", async () => {
    const text = [
      "maria@example.org",
      "https://example.org/x",
      "192.168.10.20",
      "+34 612 345 678",
      "ES91 2100 0418 4502 0005 1332",
      "4111 1111 1111 1111",
      "12345678Z",
      "3 de abril de 2025",
    ].join("\n");
    const spans = await new RulesDetector().detect(text);
    expect(spans.length).toBeGreaterThan(4);
    for (const s of spans) {
      expect(explainSpan(s).detail).not.toBe("Matched by a pattern rule.");
    }
  });

  it("tells the user when they changed the box", () => {
    const why = explainSpan({
      start: 0,
      end: 4,
      type: "PERSON",
      detector: "manual",
      score: 1,
      status: "manual",
      adjustedFrom: { detector: "model", score: 0.8 },
    });
    expect(why.source).toBe("You changed this box");
    expect(why.detail).toMatch(/language model/);
  });
});
