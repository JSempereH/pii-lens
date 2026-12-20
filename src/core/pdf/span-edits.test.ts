import { describe, expect, it } from "vitest";
import type { Span } from "../types";
import { applySpanEdits, editsTouching } from "./span-edits";

const rule = (start: number, end: number, ruleId = "email.basic"): Span => ({
  start,
  end,
  type: "EMAIL",
  detector: "rules",
  score: 0.97,
  status: "pending",
  ruleId,
});

describe("applySpanEdits", () => {
  it("with no edits returns the spans unchanged", () => {
    expect(applySpanEdits([rule(0, 5)], [])).toEqual([rule(0, 5)]);
  });

  it("set replaces the finding with a manual span and remembers what the detectors found", () => {
    const out = applySpanEdits(
      [rule(10, 30)],
      [{ kind: "set", start: 10, end: 30, to: { start: 10, end: 20 }, type: "EMAIL" }],
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      start: 10,
      end: 20,
      detector: "manual",
      status: "manual",
      adjustedFrom: { detector: "rules", ruleId: "email.basic" },
    });
  });

  it("editing the same finding twice keeps the very first origin", () => {
    const out = applySpanEdits(
      [rule(10, 30)],
      [
        { kind: "set", start: 10, end: 30, to: { start: 10, end: 20 }, type: "EMAIL" },
        { kind: "set", start: 10, end: 20, to: { start: 12, end: 18 }, type: "PERSON" },
      ],
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      start: 12,
      end: 18,
      type: "PERSON",
      adjustedFrom: { detector: "rules", ruleId: "email.basic" },
    });
  });

  it("set replaces every detection that overlapped the old box (a merged finding)", () => {
    const model: Span = { ...rule(8, 24), detector: "model", type: "PERSON", ruleId: "" };
    const out = applySpanEdits(
      [rule(10, 20), model],
      [{ kind: "set", start: 8, end: 24, to: { start: 10, end: 14 }, type: "PERSON" }],
    );
    expect(out.map((s) => [s.start, s.end])).toEqual([[10, 14]]);
  });

  it("reject keeps the finding, marked rejected, and leaves neighbours alone", () => {
    const out = applySpanEdits([rule(0, 5), rule(10, 15)], [{ kind: "reject", start: 0, end: 5 }]);
    expect(out.map((s) => s.status)).toEqual(["rejected", "pending"]);
  });

  it("add creates a manual span, and a later reject removes it again", () => {
    const added = applySpanEdits([], [{ kind: "add", start: 3, end: 9, type: "CUSTOM" }]);
    expect(added[0]).toMatchObject({ start: 3, end: 9, detector: "manual", status: "manual" });
    const gone = applySpanEdits(
      [],
      [
        { kind: "add", start: 3, end: 9, type: "CUSTOM" },
        { kind: "reject", start: 3, end: 9 },
      ],
    );
    expect(gone[0]?.status).toBe("rejected");
  });

  it("a span grown into a neighbour merges with it, as the detectors' own output does", () => {
    const out = applySpanEdits(
      [rule(0, 5), rule(10, 15)],
      [{ kind: "set", start: 0, end: 5, to: { start: 0, end: 12 }, type: "EMAIL" }],
    );
    expect(out).toHaveLength(1);
    expect([out[0]?.start, out[0]?.end]).toEqual([0, 15]);
  });

  it("editsTouching finds the edits of a finding, including those that produced it", () => {
    const e = {
      kind: "set",
      start: 10,
      end: 30,
      to: { start: 10, end: 20 },
      type: "EMAIL",
    } as const;
    const other = { kind: "reject", start: 100, end: 110 } as const;
    expect(editsTouching([e, other], { start: 12, end: 18 })).toEqual([e]);
  });
});
