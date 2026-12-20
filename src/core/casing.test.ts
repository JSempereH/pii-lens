import { describe, expect, it } from "vitest";
import { classifyCasing } from "./casing";

describe("classifyCasing", () => {
  it("recognises normal text", () => {
    expect(
      classifyCasing("Hello, my name is Maria Lopez and I live in Madrid with my family."),
    ).toBe("cased");
    expect(
      classifyCasing("Me llamo José Ibáñez y trabajo en Telefónica, en Madrid, desde hace años."),
    ).toBe("cased");
  });

  it("flags all-lowercase and all-uppercase text", () => {
    expect(
      classifyCasing("hello my name is maria lopez and i live in madrid with my family and cat"),
    ).toBe("lowercase");
    expect(
      classifyCasing("HELLO MY NAME IS MARIA LOPEZ AND I LIVE IN MADRID WITH MY FAMILY AND CAT"),
    ).toBe("uppercase");
  });

  it("does not judge short text, where the ratio is noise", () => {
    expect(classifyCasing("maria lopez")).toBe("cased");
    expect(classifyCasing("")).toBe("cased");
  });

  it("ignores digits and punctuation, and handles accents and non-Latin letters", () => {
    expect(
      classifyCasing(
        "ÁÉÍÓÚ ÑANDÚ ВАСИЛИЙ ИВАНОВ LIVES HERE 1234567890 !!! AND WORKS ELSEWHERE TOO",
      ),
    ).toBe("uppercase");
    expect(classifyCasing("1234567890 ".repeat(20))).toBe("cased");
  });

  it("treats a few capitals in otherwise lowercase text as mixed, not as lowercase", () => {
    expect(
      classifyCasing("hello my name is Maria lopez and i live in madrid with my family and my cat"),
    ).toBe("cased");
  });
});
