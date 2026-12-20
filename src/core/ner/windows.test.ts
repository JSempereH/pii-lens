import { describe, expect, it } from "vitest";
import { planWindows } from "./windows";

describe("planWindows", () => {
  it("uses a single window when everything fits", () => {
    const plan = planWindows([1, 2, 3], 10, 4);
    expect(plan.windows).toEqual([{ first: 0, end: 3 }]);
    expect(plan.owner).toEqual([0, 0, 0]);
  });

  it("returns no windows for no words", () => {
    expect(planWindows([], 10, 4)).toEqual({ windows: [], owner: [] });
  });

  it("covers every word and respects the token budget", () => {
    const counts = Array.from({ length: 200 }, (_, i) => 1 + (i % 4));
    const plan = planWindows(counts, 50, 12);
    const covered = new Set<number>();
    for (const w of plan.windows) {
      let tokens = 0;
      for (let i = w.first; i < w.end; i++) {
        covered.add(i);
        tokens += counts[i] ?? 0;
      }
      expect(tokens).toBeLessThanOrEqual(50);
    }
    expect(covered.size).toBe(200);
    expect(plan.owner).toHaveLength(200);
  });

  it("always makes progress, even with zero overlap", () => {
    const plan = planWindows(new Array<number>(30).fill(5), 10, 0);
    for (let i = 1; i < plan.windows.length; i++) {
      expect(plan.windows[i]?.first).toBeGreaterThan(plan.windows[i - 1]?.first ?? 0);
    }
    expect(plan.windows.at(-1)?.end).toBe(30);
  });

  it("overlaps consecutive windows by about the requested tokens", () => {
    const plan = planWindows(new Array<number>(100).fill(1), 20, 8);
    const [a, b] = plan.windows;
    expect((a?.end ?? 0) - (b?.first ?? 0)).toBe(8);
  });

  it("clips a single oversized word to the budget instead of looping", () => {
    const plan = planWindows([1, 999, 1], 10, 2);
    expect(plan.windows.at(-1)?.end).toBe(3);
    expect(plan.owner).toHaveLength(3);
  });

  it("owns each word by the window where it is farthest from an edge", () => {
    const plan = planWindows(new Array<number>(40).fill(1), 20, 10);
    // Word 15 sits near the end of window 0 and in the middle of window 1.
    expect(plan.windows.length).toBeGreaterThan(1);
    const w1 = plan.windows[1];
    expect(w1?.first).toBeLessThanOrEqual(15);
    expect(plan.owner[15]).toBe(1);
    expect(plan.owner[0]).toBe(0);
  });

  it("rejects a non-positive budget", () => {
    expect(() => planWindows([1], 0, 0)).toThrow(RangeError);
  });
});
