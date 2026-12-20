import { describe, expect, it } from "vitest";
import { isPlausibleModelSpan } from "./plausible";

const keep = (text: string, word: string, type: "PERSON" | "ORG" | "ADDRESS", lower = false) => {
  const start = text.indexOf(word);
  return isPlausibleModelSpan(text, start, start + word.length, type, { keepLowercase: lower });
};

describe("isPlausibleModelSpan", () => {
  it("keeps ordinary entities", () => {
    expect(keep("Contact Maria Sanchez today", "Maria Sanchez", "PERSON")).toBe(true);
    expect(keep("She works at Telefonica", "Telefonica", "ORG")).toBe(true);
    expect(keep("He lives in Madrid", "Madrid", "ADDRESS")).toBe(true);
  });

  it("drops fragments of one or two characters, but keeps initials of a person", () => {
    expect(keep("Dr. S went home", "S", "ADDRESS")).toBe(false);
    expect(keep("Contact J. Smith", "J.", "PERSON")).toBe(true);
  });

  it("drops short all-caps abbreviations as organizations and places", () => {
    expect(keep("The UAT will be signed", "UAT", "ORG")).toBe(false);
    expect(keep("Labor incl. BB und Diff", "BB", "ORG")).toBe(false);
    expect(keep("MAC address 8F:27", "MAC", "ADDRESS")).toBe(false);
    // longer all-caps names stay, and a person's initials are not touched
    expect(keep("Works for TELEFONICA now", "TELEFONICA", "ORG")).toBe(true);
    expect(keep("Signed by JF Smith", "JF", "PERSON")).toBe(true);
  });

  it("drops lowercase organizations and places in a line that has capitals", () => {
    expect(keep("Le patient a une douleur de la hanche gauche", "hanche", "ADDRESS")).toBe(false);
    expect(keep("Das Labor und die team Sitzung", "team", "ORG")).toBe(false);
    expect(keep("Frau Albers nahm Risperdal", "Risperdal", "ORG")).toBe(true);
  });

  it("never drops a lowercase person, which the recasing is meant to find", () => {
    expect(keep("Hola, soy carmen y vivo aqui", "carmen", "PERSON")).toBe(true);
  });

  it("leaves all-lowercase lines to the recasing, and everything in the aggressive profile", () => {
    expect(keep("me llamo maria sanchez y vivo en madrid", "maria sanchez", "PERSON")).toBe(true);
    expect(keep("Hola, vivo en madrid", "madrid", "ADDRESS", true)).toBe(true);
    expect(keep("Hola, vivo en madrid", "madrid", "ADDRESS", false)).toBe(false);
  });
});
