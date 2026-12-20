import { describe, expect, it } from "vitest";
import { detectEntities, type NerBackend } from "./engine";
import { classifySentence, titleCase, wordCasings } from "./recase";

describe("titleCase", () => {
  it("normalizes lowercase and uppercase words", () => {
    expect(titleCase("ortega")).toBe("Ortega");
    expect(titleCase("ORTEGA")).toBe("Ortega");
    expect(titleCase("élodie")).toBe("Élodie");
    expect(titleCase("")).toBe("");
  });
});

describe("classifySentence", () => {
  it("ignores the first letter, since every sentence starts with a capital", () => {
    expect(classifySentence("Hola, soy maria sanchez y vivo en madrid.")).toBe("lowercase");
    expect(classifySentence("hola, soy maria sanchez y vivo en madrid.")).toBe("lowercase");
  });
  it("accepts a short phrase", () => {
    expect(classifySentence("maria sanchez")).toBe("lowercase");
  });
  it("leaves normally cased sentences alone", () => {
    expect(classifySentence("Hola, soy Maria Sanchez y vivo en Madrid.")).toBe("cased");
    expect(classifySentence("Write to Maria today.")).toBe("cased");
  });
  it("recognises capitals only, and ignores too little text to judge", () => {
    expect(classifySentence("ME LLAMO CARMEN ORTEGA Y VIVO EN MADRID")).toBe("uppercase");
    expect(classifySentence("OK")).toBe("cased");
    expect(classifySentence("ab")).toBe("cased");
    expect(classifySentence("ok")).toBe("cased");
  });
});

describe("wordCasings", () => {
  const text = "Hola, soy maria sanchez. Vivo en Madrid con Pedro.\nme llamo carmen ortega";
  const words = Array.from(text.matchAll(/\p{L}+/gu), (m) => ({ start: m.index, w: m[0] }));
  it("decides sentence by sentence", () => {
    const plans = wordCasings(text, words, "auto");
    const by = new Map(words.map((x, i) => [x.w, plans[i]]));
    expect(by.get("maria")).toBe("lowercase");
    expect(by.get("Madrid")).toBe("cased");
    expect(by.get("Pedro")).toBe("cased");
    expect(by.get("carmen")).toBe("lowercase");
  });
  it("can be switched off", () => {
    expect(wordCasings(text, words, "off").every((p) => p === "cased")).toBe(true);
  });
});

describe("the model reads Title Case but offsets stay on the original text", () => {
  // A fake model that, like the real one, only recognizes capitalized names.
  const backend: NerBackend = {
    labels: ["O", "B-PER"],
    maxSequence: 512,
    clsId: 1,
    sepId: 2,
    encodeWord: (w) => [w === "Carmen" ? 50 : 51],
    infer: (ids) => {
      const out = new Float32Array(ids.length * 2);
      ids.forEach((id, t) => {
        out[t * 2 + (id === 50 ? 1 : 0)] = 8;
      });
      return Promise.resolve(out);
    },
  };
  const text =
    "me llamo carmen y vivo en una casa grande con mi familia desde hace mucho tiempo ya";

  it("finds the name in lowercase text, at the original offsets", async () => {
    const spans = await detectEntities(text, backend);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(["carmen"]);
  });
  it("finds a lowercase name in a short phrase and next to normally cased text", async () => {
    const short = "carmen";
    expect((await detectEntities(short, backend)).map((s) => short.slice(s.start, s.end))).toEqual([
      "carmen",
    ]);
    const mixed = "Hola, soy carmen y vivo en una casa grande con mi familia desde hace mucho.";
    expect((await detectEntities(mixed, backend)).map((s) => mixed.slice(s.start, s.end))).toEqual([
      "carmen",
    ]);
  });
  it("catches a lowercase name inside a normally cased sentence only in aggressive mode", async () => {
    const mixed = "Hola Pedro, soy carmen y vivo en Madrid con mi familia desde hace mucho.";
    const found = async (recase: "auto" | "aggressive"): Promise<string[]> =>
      (await detectEntities(mixed, backend, { recase })).map((s) => mixed.slice(s.start, s.end));
    expect(await found("auto")).toEqual([]);
    expect(await found("aggressive")).toEqual(["carmen"]);
  });
  it("misses it when recasing is off", async () => {
    expect(await detectEntities(text, backend, { recase: "off" })).toEqual([]);
  });
});
