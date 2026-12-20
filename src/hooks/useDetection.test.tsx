import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Detector } from "../core/detector";
import type { Span } from "../core/types";
import { useDetection } from "./useDetection";

const span = (
  start: number,
  end: number,
  detector: Span["detector"],
  type: Span["type"],
): Span => ({
  start,
  end,
  type,
  detector,
  score: 0.9,
  status: "pending",
});

function detector(
  id: string,
  kind: Span["detector"],
  run: (text: string) => Promise<readonly Span[]>,
): Detector {
  return { id, kind, version: "test", detect: (text) => run(text) };
}

describe("useDetection with several detectors", () => {
  it("shows the fast detector first and merges the slow one when it finishes", async () => {
    let finishSlow: (spans: readonly Span[]) => void = () => undefined;
    const fast = detector("fast", "rules", () => Promise.resolve([span(0, 3, "rules", "EMAIL")]));
    const slow = detector(
      "slow",
      "model",
      () =>
        new Promise((resolve) => {
          finishSlow = resolve;
        }),
    );
    const detectors = [fast, slow];
    const { result } = renderHook(() => useDetection("abc def", detectors));

    await waitFor(() => {
      expect(result.current.analysis.spans).toHaveLength(1);
    });
    expect(result.current.working).toBe(true);
    expect(result.current.analysis.complete).toBe(false);

    act(() => {
      finishSlow([span(4, 7, "model", "PERSON")]);
    });
    await waitFor(() => {
      expect(result.current.analysis.spans).toHaveLength(2);
    });
    expect(result.current.working).toBe(false);
    expect(result.current.analysis.complete).toBe(true);
  });

  it("keeps the other detectors' results when one fails, and reports the failure", async () => {
    const good = detector("rules", "rules", () => Promise.resolve([span(0, 3, "rules", "EMAIL")]));
    const bad = detector("ner", "model", () => Promise.reject(new Error("worker crashed")));
    const detectors = [good, bad];
    const { result } = renderHook(() => useDetection("abc def", detectors));

    await waitFor(() => {
      expect(result.current.error).toBe("ner: worker crashed");
    });
    expect(result.current.analysis.spans).toHaveLength(1);
    expect(result.current.analysis.complete).toBe(true);
    expect(result.current.working).toBe(false);
  });

  it("re-runs when a detector is added for the same text (the model becoming ready)", async () => {
    const rules = detector("rules", "rules", () => Promise.resolve([span(0, 3, "rules", "EMAIL")]));
    const model = detector("ner", "model", () => Promise.resolve([span(4, 7, "model", "PERSON")]));
    const { result, rerender } = renderHook(
      ({ list }: { list: readonly Detector[] }) => useDetection("abc def", list),
      { initialProps: { list: [rules] as readonly Detector[] } },
    );
    await waitFor(() => {
      expect(result.current.analysis.spans).toHaveLength(1);
    });
    rerender({ list: [rules, model] });
    await waitFor(() => {
      expect(result.current.analysis.spans).toHaveLength(2);
    });
  });

  it("ignores results of a superseded text", async () => {
    const finishers: Record<string, (s: readonly Span[]) => void> = {};
    const slow = detector(
      "slow",
      "model",
      (text) =>
        new Promise((resolve) => {
          finishers[text] = resolve;
        }),
    );
    const detectors = [slow];
    const { result, rerender } = renderHook(
      ({ text }: { text: string }) => useDetection(text, detectors),
      { initialProps: { text: "first text" } },
    );
    await waitFor(() => {
      expect(finishers["first text"]).toBeDefined();
    });
    rerender({ text: "second text" });
    await waitFor(() => {
      expect(finishers["second text"]).toBeDefined();
    });
    act(() => {
      finishers["first text"]?.([span(0, 5, "model", "PERSON")]);
      finishers["second text"]?.([]);
    });
    await waitFor(() => {
      expect(result.current.analysis.text).toBe("second text");
    });
    expect(result.current.analysis.spans).toEqual([]);
  });

  it("keeps the model's earlier findings, moved, while a new analysis runs after an edit", async () => {
    let finish: (spans: readonly Span[]) => void = () => undefined;
    let first = true;
    const model = detector("ner", "model", () => {
      if (first) {
        first = false;
        return Promise.resolve([span(0, 3, "model", "PERSON")]);
      }
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const rules = detector("rules", "rules", () => Promise.resolve([]));
    const detectors = [rules, model];
    const { result, rerender } = renderHook(
      ({ text }: { text: string }) => useDetection(text, detectors),
      { initialProps: { text: "Ana lives here" } },
    );
    await waitFor(() => {
      expect(result.current.analysis.spans).toHaveLength(1);
    });
    expect(result.current.analysis.complete).toBe(true);

    rerender({ text: "Ana lives here today" });
    await waitFor(() => {
      expect(result.current.analysis.text).toBe("Ana lives here today");
    });
    // The model has not answered for the new text, yet the earlier finding is still there.
    expect(result.current.analysis.complete).toBe(false);
    expect(result.current.analysis.spans.map((s) => [s.start, s.end])).toEqual([[0, 3]]);

    act(() => {
      finish([]);
    });
    await waitFor(() => {
      expect(result.current.analysis.complete).toBe(true);
    });
    expect(result.current.analysis.spans).toEqual([]);
  });

  it("handles an empty detector list", async () => {
    const none: readonly Detector[] = [];
    const { result } = renderHook(() => useDetection("abc", none));
    await waitFor(() => {
      expect(result.current.analysis.text).toBe("abc");
    });
    expect(result.current.analysis.complete).toBe(true);
  });
});
