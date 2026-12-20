import { describe, expect, it } from "vitest";
import { cachedBackend } from "./cached-backend";
import { detectEntities, type NerBackend } from "./engine";

const LABELS = ["O", "B-PER", "I-PER"];

function fake(tagged: Record<string, string>): NerBackend & { runs: number } {
  const vocab: string[] = [];
  const idFor = (w: string): number => {
    let i = vocab.indexOf(w);
    if (i < 0) {
      vocab.push(w);
      i = vocab.length - 1;
    }
    return i + 10;
  };
  const b = {
    runs: 0,
    labels: LABELS,
    maxSequence: 512,
    clsId: 1,
    sepId: 2,
    encodeWord: (w: string) => [idFor(w)],
    infer: (ids: readonly number[]) => {
      b.runs++;
      const out = new Float32Array(ids.length * LABELS.length);
      ids.forEach((id, t) => {
        const word = id >= 10 ? vocab[id - 10] : undefined;
        const label = (word === undefined ? undefined : tagged[word]) ?? "O";
        out[t * LABELS.length + LABELS.indexOf(label)] = 8;
      });
      return Promise.resolve(out);
    },
  };
  return b;
}

describe("cachedBackend", () => {
  const tagged = { Ana: "B-PER", Ruiz: "I-PER" };

  it("gives the same spans as the plain backend and skips repeated sequences", async () => {
    const plain = fake(tagged);
    const wrapped = fake(tagged);
    const cached = cachedBackend(wrapped);
    const text = "Ana Ruiz lives here";
    const expected = await detectEntities(text, plain);
    expect(await detectEntities(text, cached)).toEqual(expected);
    expect(await detectEntities(text, cached)).toEqual(expected);
    expect(wrapped.runs).toBe(1);
    // A threshold change decodes the same logits again.
    await detectEntities(text, cached, { threshold: 0.2 });
    expect(wrapped.runs).toBe(1);
  });

  it("runs the model for a text it has not seen", async () => {
    const wrapped = fake(tagged);
    const cached = cachedBackend(wrapped);
    await detectEntities("Ana Ruiz", cached);
    await detectEntities("Ana Ruiz again", cached);
    expect(wrapped.runs).toBe(2);
  });

  it("forgets the oldest sequence when full", async () => {
    const wrapped = fake(tagged);
    const cached = cachedBackend(wrapped, 2);
    await cached.infer([1, 11, 2]);
    await cached.infer([1, 12, 2]);
    await cached.infer([1, 13, 2]);
    await cached.infer([1, 11, 2]);
    expect(wrapped.runs).toBe(4);
    await cached.infer([1, 13, 2]);
    expect(wrapped.runs).toBe(4);
  });

  it("does not hand out a buffer the wrapped backend may reuse", async () => {
    const shared = new Float32Array(3);
    const reusing: NerBackend = {
      ...fake(tagged),
      infer: () => {
        shared.fill(1);
        return Promise.resolve(shared);
      },
    };
    const cached = cachedBackend(reusing);
    const first = await cached.infer([1, 10, 2]);
    shared.fill(9);
    expect(Array.from(first)).toEqual([1, 1, 1]);
  });
});
