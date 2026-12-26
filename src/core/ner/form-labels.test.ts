import { describe, expect, it } from "vitest";
import { endBeforeFormLabel } from "./form-labels";

/** What stays covered when a model marks `found` inside `text`. */
const kept = (text: string, found: string): string => {
  const start = text.indexOf(found);
  if (start < 0) throw new Error(`"${found}" is not in the text`);
  return text.slice(start, endBeforeFormLabel(text, start, start + found.length));
};

describe("endBeforeFormLabel", () => {
  it("gives back the label of the next line", () => {
    expect(kept("Paciente: maria lopez\nDomicilio: calle Mayor", "maria lopez\nDomicilio")).toBe(
      "maria lopez",
    );
    expect(kept("Ana Ruiz\r\nTELÉFONO : 600", "Ana Ruiz\r\nTELÉFONO")).toBe("Ana Ruiz");
    expect(kept("Ana Ruiz \n\n  Dirección: x", "Ana Ruiz \n\n  Dirección")).toBe("Ana Ruiz");
    expect(kept("Ana Ruiz\nDNI: 1", "Ana Ruiz\nDNI:")).toBe("Ana Ruiz");
  });

  it("recognises a longer label of which only the first words were taken", () => {
    expect(kept("Ana Ruiz\nFecha de nacimiento: 1990", "Ana Ruiz\nFecha")).toBe("Ana Ruiz");
  });

  it("leaves nothing of a span that is only a label", () => {
    expect(kept("Ana Ruiz\nDomicilio: x", "Domicilio")).toBe("");
    expect(kept("  Domicilio: x", "Domicilio")).toBe("");
    expect(kept("Vive en Domicilio: x", "Domicilio")).toBe("Domicilio");
  });

  it("only gives back the label when the name itself is broken over two lines", () => {
    expect(kept("Ana\nRuiz\nDomicilio: x", "Ana\nRuiz\nDomicilio")).toBe("Ana\nRuiz");
  });

  it.each([
    ["a surname on the next line", "Ana\nRuiz: presente", "Ana\nRuiz"],
    ["a surname before a label", "Ana\nRuiz Domicilio: x", "Ana\nRuiz Domicilio"],
    ["a label without a colon", "Ana Ruiz\nDomicilio en Lugo", "Ana Ruiz\nDomicilio"],
    ["a value after the colon", "Ana Ruiz\nNombre: Eva", "Ana Ruiz\nNombre: Eva"],
    ["no line break", "Ana Domicilio: x", "Ana Domicilio"],
    ["a surname that is also a label word", "Ana\nCalle: x", "Ana\nCalle"],
  ])("leaves everything covered with %s", (_, text, found) => {
    expect(kept(text, found)).toBe(found);
  });
});
