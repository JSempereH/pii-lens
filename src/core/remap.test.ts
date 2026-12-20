import { describe, expect, it } from "vitest";
import { remapSpans } from "./remap";
import type { Span } from "./types";

const span = (start: number, end: number): Span => ({
  start,
  end,
  type: "PERSON",
  detector: "model",
  score: 0.9,
  status: "pending",
});

describe("remapSpans", () => {
  const before = "Hi Ana Ruiz, call Bob";
  const spans = [span(3, 11), span(18, 21)];

  it("keeps spans before an edit and shifts spans after it", () => {
    const after = "Hi Ana Ruiz, please call Bob";
    expect(remapSpans(before, after, spans)).toEqual([span(3, 11), span(25, 28)]);
  });

  it("keeps a span when text is typed right after it", () => {
    expect(remapSpans(before, "Hi Ana Ruiz!, call Bob", spans)[0]).toEqual(span(3, 11));
  });

  it("drops a span the edit changes", () => {
    expect(remapSpans(before, "Hi Ana Rxiz, call Bob", spans)).toEqual([span(18, 21)]);
  });

  it("shifts back after a deletion and handles text that became empty", () => {
    expect(remapSpans(before, "Hi Ana Ruiz, Bob", spans)[1]).toEqual(span(13, 16));
    expect(remapSpans(before, "", spans)).toEqual([]);
  });

  it("is the identity for the same text", () => {
    expect(remapSpans(before, before, spans)).toEqual(spans);
  });
});
