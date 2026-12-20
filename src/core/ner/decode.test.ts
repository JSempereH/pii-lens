import { describe, expect, it } from "vitest";
import { decodeEntities, softmax, type WordPrediction } from "./decode";

const LABELS = ["O", "B-DATE", "I-DATE", "B-PER", "I-PER", "B-ORG", "I-ORG", "B-LOC", "I-LOC"];

/** Builds a probability vector from a few label masses; the rest goes to O. */
function dist(masses: Record<string, number> = {}): number[] {
  const out = LABELS.map((l) => masses[l] ?? 0);
  out[0] = 1 - out.reduce((a, b) => a + b, 0);
  return out;
}

function predict(text: string, spec: [string, Record<string, number>?][]): WordPrediction[] {
  const words: WordPrediction[] = [];
  let from = 0;
  for (const [w, masses] of spec) {
    const start = text.indexOf(w, from);
    words.push({ start, end: start + w.length, probs: dist(masses) });
    from = start + w.length;
  }
  return words;
}

describe("softmax", () => {
  it("sums to one and is shift invariant", () => {
    const a = softmax([1, 2, 3], 0, 3);
    const b = softmax([101, 102, 103], 0, 3);
    expect(a.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 10);
    expect(a[2]).toBeCloseTo(b[2] ?? 0, 10);
  });

  it("does not overflow on large logits", () => {
    const p = softmax([1000, 0, -1000], 0, 3);
    expect(p[0]).toBeCloseTo(1, 10);
    expect(Number.isNaN(p[1])).toBe(false);
  });

  it("reads from an offset", () => {
    const p = softmax([9, 9, 0, 0], 2, 2);
    expect(p).toEqual([0.5, 0.5]);
  });
});

describe("decodeEntities", () => {
  it("groups a multi-word entity and scores it with the mean P(entity)", () => {
    const text = "Ana Ruiz vive aqui";
    const words = predict(text, [
      ["Ana", { "I-PER": 0.9 }],
      ["Ruiz", { "I-PER": 0.7 }],
      ["vive"],
      ["aqui"],
    ]);
    const out = decodeEntities(words, text, LABELS, 0.5);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ start: 0, end: 8, label: "PER" });
    expect(out[0]?.score).toBeCloseTo(0.8, 10);
  });

  it("flags a word when P(entity) passes the threshold even if O still wins the argmax", () => {
    const text = "Ana";
    const words = predict(text, [["Ana", { "I-PER": 0.3, "I-ORG": 0.25 }]]);
    // P(O) = 0.45 is the largest single mass, but P(entity) = 0.55.
    expect(decodeEntities(words, text, LABELS, 0.5)).toHaveLength(1);
    expect(decodeEntities(words, text, LABELS, 0.6)).toHaveLength(0);
  });

  it("picks the type with the largest combined B- and I- mass", () => {
    const text = "Madrid";
    const words = predict(text, [["Madrid", { "B-LOC": 0.2, "I-LOC": 0.4, "I-ORG": 0.35 }]]);
    expect(decodeEntities(words, text, LABELS, 0.5)[0]?.label).toBe("LOC");
  });

  it("splits back-to-back entities of the same type at a B- word", () => {
    const text = "Ana Luis";
    const words = predict(text, [
      ["Ana", { "I-PER": 0.95 }],
      ["Luis", { "B-PER": 0.95 }],
    ]);
    const out = decodeEntities(words, text, LABELS, 0.5);
    expect(out.map((e) => text.slice(e.start, e.end))).toEqual(["Ana", "Luis"]);
  });

  it("does not merge adjacent entities of different types", () => {
    const text = "Ana Acme";
    const words = predict(text, [
      ["Ana", { "I-PER": 0.95 }],
      ["Acme", { "I-ORG": 0.95 }],
    ]);
    expect(decodeEntities(words, text, LABELS, 0.5)).toHaveLength(2);
  });

  it("separates entities with an unflagged word between them", () => {
    const text = "Ana y Luis";
    const words = predict(text, [["Ana", { "I-PER": 0.9 }], ["y"], ["Luis", { "I-PER": 0.9 }]]);
    expect(decodeEntities(words, text, LABELS, 0.5)).toHaveLength(2);
  });

  it("starts an entity on I- without a preceding B-", () => {
    const text = "x Ana";
    const words = predict(text, [["x"], ["Ana", { "I-PER": 0.9 }]]);
    expect(decodeEntities(words, text, LABELS, 0.5)[0]?.start).toBe(2);
  });

  it("keeps inner punctuation but trims trailing punctuation", () => {
    const text = "J. Smith.";
    const words = predict(text, [
      ["J", { "I-PER": 0.9 }],
      [".", { "I-PER": 0.9 }],
      ["Smith", { "I-PER": 0.9 }],
      [".", { "I-PER": 0.9 }],
    ]);
    const out = decodeEntities(words, text, LABELS, 0.5);
    expect(text.slice(out[0]?.start, out[0]?.end)).toBe("J. Smith");
  });

  it("never starts an entity on punctuation", () => {
    const text = "( Ana";
    const words = predict(text, [
      ["(", { "I-PER": 0.9 }],
      ["Ana", { "I-PER": 0.9 }],
    ]);
    const out = decodeEntities(words, text, LABELS, 0.5);
    expect(out.map((e) => text.slice(e.start, e.end))).toEqual(["Ana"]);
  });

  it("drops an entity that is only punctuation", () => {
    const text = "a . b";
    const words = predict(text, [["a"], [".", { "I-PER": 0.9 }], ["b"]]);
    expect(decodeEntities(words, text, LABELS, 0.5)).toEqual([]);
  });

  it("returns nothing for text without entities", () => {
    const text = "nada que ver";
    expect(decodeEntities(predict(text, [["nada"], ["que"], ["ver"]]), text, LABELS, 0.5)).toEqual(
      [],
    );
  });
});

describe("per-label thresholds", () => {
  it("applies the threshold of the winning type, so one type can be more sensitive", () => {
    const text = "Ana Acme";
    const words = predict(text, [
      ["Ana", { "I-PER": 0.3 }], // P(entity) 0.3
      ["Acme", { "I-ORG": 0.3 }], // P(entity) 0.3
    ]);
    expect(decodeEntities(words, text, LABELS, 0.5)).toHaveLength(0);
    const out = decodeEntities(words, text, LABELS, { PER: 0.2, ORG: 0.5 });
    expect(out.map((e) => e.label)).toEqual(["PER"]);
  });

  it("falls back to 0.5 for a label that is not listed", () => {
    const text = "Madrid";
    const words = predict(text, [["Madrid", { "I-LOC": 0.6 }]]);
    expect(decodeEntities(words, text, LABELS, { PER: 0.1 })).toHaveLength(1);
    const weak = predict(text, [["Madrid", { "I-LOC": 0.4 }]]);
    expect(decodeEntities(weak, text, LABELS, { PER: 0.1 })).toHaveLength(0);
  });
});
