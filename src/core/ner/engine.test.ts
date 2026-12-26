import { describe, expect, it } from "vitest";
import { detectEntities, type NerBackend } from "./engine";

const LABELS = ["O", "B-DATE", "I-DATE", "B-PER", "I-PER", "B-ORG", "I-ORG", "B-LOC", "I-LOC"];
const CLS = 1;
const SEP = 2;

/**
 * Fake model. Each word becomes `ceil(len / 3)` word pieces, all carrying the
 * word's vocabulary id. `labelOf` says which words are entities.
 */
function fakeBackend(
  labelOf: Record<string, string>,
  opts: { maxSequence?: number; calls?: number[][] } = {},
): NerBackend {
  const vocab: string[] = [];
  const idFor = (w: string): number => {
    let i = vocab.indexOf(w);
    if (i < 0) {
      vocab.push(w);
      i = vocab.length - 1;
    }
    return i + 10;
  };
  return {
    labels: LABELS,
    maxSequence: opts.maxSequence ?? 512,
    clsId: CLS,
    sepId: SEP,
    encodeWord: (w) => Array.from({ length: Math.ceil(w.length / 3) }, () => idFor(w)),
    infer: (ids) => {
      opts.calls?.push([...ids]);
      const out = new Float32Array(ids.length * LABELS.length);
      ids.forEach((id, t) => {
        const word = id >= 10 ? vocab[id - 10] : undefined;
        const label = word === undefined ? "O" : (labelOf[word] ?? "O");
        out[t * LABELS.length + LABELS.indexOf(label)] = 8;
      });
      return Promise.resolve(out);
    },
  };
}

describe("detectEntities", () => {
  it("maps model labels to entity types with exact offsets", async () => {
    const text = "Contact Ana Ruiz at Acme in Madrid.";
    const spans = await detectEntities(
      text,
      fakeBackend({
        Ana: "I-PER",
        Ruiz: "I-PER",
        Acme: "I-ORG",
        Madrid: "I-LOC",
      }),
    );
    expect(spans.map((s) => [s.type, text.slice(s.start, s.end)])).toEqual([
      ["PERSON", "Ana Ruiz"],
      ["ORG", "Acme"],
      ["ADDRESS", "Madrid"],
    ]);
    for (const s of spans) {
      expect(s.detector).toBe("model");
      expect(s.status).toBe("pending");
      expect(s.score).toBeGreaterThan(0.9);
    }
  });

  it("wraps each sequence in [CLS] and [SEP]", async () => {
    const calls: number[][] = [];
    await detectEntities("Ana", fakeBackend({}, { calls }));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe(CLS);
    expect(calls[0]?.at(-1)).toBe(SEP);
  });

  it("returns nothing and never calls the model for empty text", async () => {
    const calls: number[][] = [];
    expect(await detectEntities("  \n ", fakeBackend({}, { calls }))).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("scans the whole text by windowing and never exceeds the model limit", async () => {
    const calls: number[][] = [];
    const filler = Array.from({ length: 600 }, () => "word").join(" ");
    const text = `${filler} Ana Ruiz ${filler}`;
    const spans = await detectEntities(
      text,
      fakeBackend({ Ana: "I-PER", Ruiz: "I-PER" }, { maxSequence: 128, calls }),
    );
    expect(calls.length).toBeGreaterThan(5);
    for (const c of calls) expect(c.length).toBeLessThanOrEqual(128);
    expect(spans).toHaveLength(1);
    expect(text.slice(spans[0]?.start, spans[0]?.end)).toBe("Ana Ruiz");
  });

  it("finds an entity in the very last words of a long text", async () => {
    const text = `${Array.from({ length: 500 }, () => "x").join(" ")} Zed Quill`;
    const spans = await detectEntities(
      text,
      fakeBackend({ Zed: "I-PER", Quill: "I-PER" }, { maxSequence: 64 }),
    );
    expect(text.slice(spans.at(-1)?.start, spans.at(-1)?.end)).toBe("Zed Quill");
  });

  it("does not duplicate or cut an entity that sits in a window overlap", async () => {
    const left = Array.from({ length: 60 }, () => "ab").join(" ");
    const text = `${left} Ana Ruiz ${left}`;
    for (const maxSequence of [40, 50, 64, 100]) {
      const spans = await detectEntities(
        text,
        fakeBackend({ Ana: "I-PER", Ruiz: "I-PER" }, { maxSequence }),
      );
      expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(["Ana Ruiz"]);
    }
  });

  it("does not take the label of the next form field for part of a name", async () => {
    const text = "Paciente: maria lopez\nDomicilio: calle Mayor";
    const spans = await detectEntities(
      text,
      fakeBackend({
        Maria: "I-PER",
        maria: "I-PER",
        Lopez: "I-PER",
        lopez: "I-PER",
        Domicilio: "I-PER",
      }),
    );
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(["maria lopez"]);
  });

  it("clips a single enormous word instead of failing", async () => {
    const calls: number[][] = [];
    const text = `${"a".repeat(3000)} Ana`;
    const spans = await detectEntities(
      text,
      fakeBackend({ Ana: "I-PER" }, { maxSequence: 32, calls }),
    );
    for (const c of calls) expect(c.length).toBeLessThanOrEqual(32);
    expect(text.slice(spans[0]?.start, spans[0]?.end)).toBe("Ana");
  });

  it("honours the threshold", async () => {
    const backend = fakeBackend({ Ana: "I-PER" });
    expect(await detectEntities("Ana", backend, { threshold: 0.5 })).toHaveLength(1);
    expect(await detectEntities("Ana", backend, { threshold: 1.01 })).toHaveLength(0);
  });

  it("aborts between windows", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      detectEntities("Ana Ruiz", fakeBackend({}), { signal: controller.signal }),
    ).rejects.toThrow();
  });
});
