import { describe, expect, it } from "vitest";
import { ocrWorkers } from "./concurrency";

describe("ocrWorkers", () => {
  it("uses one worker per two cores, between 1 and 3", () => {
    expect(ocrWorkers(1)).toBe(1);
    expect(ocrWorkers(2)).toBe(1);
    expect(ocrWorkers(4)).toBe(2);
    expect(ocrWorkers(8)).toBe(3);
    expect(ocrWorkers(64)).toBe(3);
  });
  it("falls back to a single worker when the core count is unknown", () => {
    expect(ocrWorkers(Number.NaN)).toBe(1);
    expect(ocrWorkers(0)).toBe(1);
  });
});
