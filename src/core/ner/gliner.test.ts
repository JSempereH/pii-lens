import { describe, expect, it, vi } from "vitest";
import {
  chunks,
  greedy,
  MAX_WIDTH,
  predictEntities,
  splitWords,
  wordWindows,
  type GlinerBackend,
  type GlinerInputs,
  type PieceResult,
} from "./gliner";

/** Two ids per word, and a model that finds every word starting with "x" as the first label. */
function fakeBackend() {
  const calls: GlinerInputs[] = [];
  let words: string[] = [];
  const backend: GlinerBackend = {
    clsId: 1,
    sepId: 2,
    encodeWord: (w) => {
      words.push(w);
      return [10, 11];
    },
    infer: (inputs) => {
      calls.push(inputs);
      const own = words.slice(-inputs.words);
      words = [];
      const labels = 2;
      const logits = new Float32Array(inputs.words * MAX_WIDTH * labels).fill(-9);
      own.forEach((w, i) => {
        if (w.startsWith("x")) logits[i * MAX_WIDTH * labels] = 3;
      });
      return Promise.resolve(logits);
    },
  };
  return { backend, calls };
}
const LABELS = ["person", "city"];

describe("GLiNER in the browser", () => {
  it("splits words as the Python package does, with offsets in code points", () => {
    expect(splitWords("Pérez-Gómez, jose_perez@example.org ☕!").map((w) => w.text)).toEqual([
      "Pérez-Gómez",
      ",",
      "jose_perez",
      "@",
      "example",
      ".",
      "org",
      "☕",
      "!",
    ]);
    expect(splitWords("😀 xa")).toEqual([
      { text: "😀", start: 0, end: 1 },
      { text: "xa", start: 2, end: 4 },
    ]);
  });

  it("keeps the best of overlapping spans", () => {
    expect(
      greedy([
        [0, 1, 0, 0.6],
        [1, 2, 1, 0.9],
        [3, 3, 0, 0.7],
        [3, 3, 1, 0.8],
      ]),
    ).toEqual([
      [1, 2, 1, 0.9],
      [3, 3, 1, 0.8],
    ]);
  });

  it("covers long texts with overlapping pieces and windows, like the desktop engine", () => {
    expect(wordWindows(0)).toEqual([]);
    expect(wordWindows(384)).toEqual([[0, 384]]);
    expect(wordWindows(500)).toEqual([
      [0, 384],
      [336, 500],
    ]);
    const text = Array.from("word ".repeat(500));
    const c = chunks(text, 1000, 150);
    expect(c[0]).toEqual([0, 999]);
    expect(c.at(-1)?.[1]).toBe(text.length);
    for (const [i, [start]] of c.entries())
      if (i > 0) expect(start).toBeLessThan(c[i - 1]?.[1] ?? 0);
    // A text without spaces is still covered.
    expect(chunks(Array.from("a".repeat(2500)), 1000, 150).at(-1)?.[1]).toBe(2500);
  });

  it("builds the prompt and marks the first token of each word", async () => {
    const { backend, calls } = fakeBackend();
    await predictEntities("uno dos", LABELS, 0.5, backend);
    const input = calls[0];
    // [CLS], two labels with their marks (4 words), <<SEP>>, two words, [SEP].
    expect(input?.inputIds).toHaveLength(1 + 2 * (4 + 1 + 2) + 1);
    expect(input?.wordsMask).toEqual([...Array<number>(11).fill(0), 1, 0, 2, 0, 0]);
    expect(input?.spanMask.filter(Boolean)).toHaveLength(3);
  });

  it("gives offsets in UTF-16 units and says how far it is", async () => {
    const { backend } = fakeBackend();
    const text = `😀 xana ${"palabra ".repeat(200)}xoel`;
    const onPiece = vi.fn();
    const found = await predictEntities(text, LABELS, 0.5, backend, { onPiece });
    expect(found.map((e) => [text.slice(e.start, e.end), e.label])).toEqual([
      ["xana", "person"],
      ["xoel", "person"],
    ]);
    expect(onPiece.mock.calls).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
  });

  it("runs only the pieces an edit changed, and stops when cancelled", async () => {
    const { backend, calls } = fakeBackend();
    const cache = new Map<string, PieceResult>();
    const text = "palabra ".repeat(200);
    await predictEntities(text, LABELS, 0.5, backend, { cache });
    const before = calls.length;
    await predictEntities(`${text}xoel`, LABELS, 0.5, backend, { cache });
    expect(calls.length).toBe(before + 1);
    await expect(
      predictEntities("otra", LABELS, 0.5, backend, { signal: AbortSignal.abort() }),
    ).rejects.toThrow();
    expect(calls.length).toBe(before + 1);
  });

  it("refuses an output of another shape", async () => {
    const { backend } = fakeBackend();
    await expect(
      predictEntities("a", LABELS, 0.5, {
        ...backend,
        infer: () => Promise.resolve(new Float32Array(3)),
      }),
    ).rejects.toThrow(/output size/);
  });
});
