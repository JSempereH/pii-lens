import { cifOk, dniLetterOk, nieLetterOk, steuerIdOk } from "./validators";
import { digitsOf, NA, NB, whole, type Rule } from "./types";

const SEPARATOR = /[ -]/;
const DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";

/** Compact form without separators. */
const compact = (s: string): string => s.replace(/[ .-]/g, "");

/**
 * With separators, letters must be uppercase. This keeps ordinary words such as
 * "12345678 a" (a preposition after a number) from being read as an identifier.
 */
const caseOk = (raw: string): boolean => !SEPARATOR.test(raw) || raw === raw.toUpperCase();

export const dniRule: Rule = {
  id: "id.es-dni",
  type: "ID_NUMBER",
  // Also with thousands separators, as many Spanish forms print it: "12.345.678-Z", "1.234.567 L".
  pattern: new RegExp(
    String.raw`${NB}(?:\d{8}|(?<![.,])\d{1,2}\.\d{3}\.\d{3})[ \-]?[A-Za-z]${NA}`,
    "gu",
  ),
  refine: (m) => {
    const raw = m[0];
    if (!caseOk(raw)) return null;
    const id = compact(raw).padStart(9, "0");
    if (dniLetterOk(id)) return whole(m, 1);
    // "12.345.678 A" can be an amount and the next word, so dots need the right letter.
    if (raw.includes(".") && raw.includes(" ")) return null;
    // Right shape, wrong control letter: probably a typo of a real DNI.
    const letter = id.slice(-1);
    return letter === letter.toUpperCase() && DNI_LETTERS.includes(letter) ? whole(m, 0.5) : null;
  },
  locales: ["es"],
};

export const nieRule: Rule = {
  id: "id.es-nie",
  type: "ID_NUMBER",
  pattern: new RegExp(String.raw`${NB}[XYZxyz][ \-]?\d{7}[ \-]?[A-Za-z]${NA}`, "gu"),
  refine: (m) => {
    const raw = m[0];
    if (!caseOk(raw)) return null;
    const id = compact(raw);
    if (nieLetterOk(id)) return whole(m, 1);
    return id === id.toUpperCase() ? whole(m, 0.5) : null;
  },
  locales: ["es"],
};

export const cifRule: Rule = {
  id: "id.es-cif",
  type: "ID_NUMBER",
  pattern: new RegExp(String.raw`${NB}[ABCDEFGHJNPQRSUVW][ \-]?\d{7}[ \-]?[0-9A-J]${NA}`, "gu"),
  // About 1 in 10 random strings of this shape pass the check, so cap the score below 1.
  refine: (m) => (cifOk(compact(m[0])) ? whole(m, 0.9) : null),
  locales: ["es"],
};

export const steuerIdRule: Rule = {
  id: "id.de-steuer-id",
  type: "ID_NUMBER",
  pattern: new RegExp(String.raw`${NB}(?:\d{11}|\d{2} \d{3} \d{3} \d{3})${NA}`, "gu"),
  refine: (m) => (steuerIdOk(digitsOf(m[0])) ? whole(m, 0.95) : null),
  locales: ["de"],
};

/**
 * US social security number written 123-45-6789. The structure excludes what the SSA never
 * issues (area 000, 666 and 900-999, group 00, serial 0000). It has no checksum, so the score stays
 * below 1, and a nearby "SSN" or "social security" raises it.
 */
export const ssnUsRule: Rule = {
  id: "id.us-ssn",
  type: "ID_NUMBER",
  pattern: new RegExp(String.raw`${NB}\d{3}-\d{2}-\d{4}${NA}`, "gu"),
  refine: (m) => {
    const [area, groupNo, serial] = m[0].split("-");
    if (area === "000" || area === "666" || (area ?? "").startsWith("9")) return null;
    if (groupNo === "00" || serial === "0000") return null;
    return whole(m, 0.7);
  },
  context: {
    words: ["ssn", "social security", "social security number", "ss#", "tax id", "taxpayer"],
    before: 40,
    boost: 0.2,
  },
  locales: ["en"],
};

/**
 * An identifier that has no checksum we know, introduced by its name: "passport no.
 * X1234567", "Ausweis: L01X00T47", "SSN 123-45-6789". Only the value is flagged.
 */
export const idKeywordRule: Rule = {
  id: "id.keyword",
  type: "ID_NUMBER",
  pattern: new RegExp(
    String.raw`${NB}(?:passport|pasaporte|passeport|reisepass|personalausweis|ausweis|dni|nif|nie|ssn|social security(?: number)?|n[uú]mero de (?:documento|identidad)|document(?:o)? (?:n[uú]mero|no\.?)|carte d['’]identit[ée]|id card)(?:[ \t]*(?:no\.?|nr\.?|n[ºo°.]|number|n[uú]mero|#))?[ \t]*[:#]?[ \t]*([A-Z0-9][A-Z0-9 \-]{4,16}[A-Z0-9])${NA}`,
    "giu",
  ),
  refine: (m) => {
    // The pattern is case insensitive for the keyword, so cut the value at the first
    // token that is not made of capitals and digits ("X1234567 issued" is X1234567).
    const tokens = (m[1] ?? "").split(" ");
    const kept = tokens.filter((t, i) => (i === 0 ? /\d/.test(t) : /^[A-Z0-9-]+$/.test(t)));
    const value = tokens.slice(0, kept.length).join(" ");
    if (kept.length === 0 || digitsOf(value).length < 4) return null;
    return {
      offset: m[0].indexOf(value, m[0].length - (m[1] ?? "").length),
      length: value.length,
      score: 0.7,
    };
  },
};

export const idRules: readonly Rule[] = [
  dniRule,
  nieRule,
  cifRule,
  steuerIdRule,
  ssnUsRule,
  idKeywordRule,
];
