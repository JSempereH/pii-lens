import { join } from "node:path";
import { LIMITS, PRINCIPLES } from "../app/principles";
import { TYPE_LABEL } from "../core/certificate";
import { explainSpan } from "../core/explain";
import { SENSITIVITY_LABEL } from "../core/ner/profiles";
import { BUILTIN_PROFILES } from "../core/profiles";
import { RULES } from "../core/rules/all";
import type { Span } from "../core/types";
import { collectMessages, collectTexts } from "./collect";
import { ES } from "./es";
import { getLang, setLang, translate } from ".";

const SRC = join(import.meta.dirname, "..");
/** True when Spanish has its own text, or says the same on purpose ("IBAN"). */
const known = (text: string): boolean => Object.hasOwn(ES, text) || translate("es", text) !== text;

/** What the core says to the user. Left out: messages about the model's files, for whoever builds it. */
const CORE_FILES = [
  "allowlist.ts",
  "batch.ts",
  "docx/index.ts",
  "docx/package.ts",
  "ner/profiles.ts",
  "ocr/image.ts",
  "open-file.ts",
  "pdf/index.ts",
  "profiles.ts",
  "risk.ts",
];
/** Internal errors nobody should see, one with a parser's own message, and one checked below. */
const NOT_TRANSLATED = [
  /^A rebuilt page is missing/,
  /^Could not parse/,
  /^7: 7/,
  /^The text is all 7/,
];

describe("Spanish", () => {
  it("has every text of the interface", () => {
    const missing = [...collectTexts(SRC)].filter(([text]) => !known(text));
    expect(missing).toEqual([]);
  });

  it("has every sentence the core hands to the interface", () => {
    const missing = CORE_FILES.flatMap((f) => collectMessages(join(SRC, "core", f))).filter(
      (m) => !known(m) && !NOT_TRANSLATED.some((r) => r.test(m)),
    );
    expect(missing).toEqual([]);
  });

  it("has the tables: types, profiles, sensitivity, principles and limits", () => {
    const texts = [
      ...Object.values(TYPE_LABEL),
      ...Object.values(BUILTIN_PROFILES).map((p) => p.name),
      ...Object.values(SENSITIVITY_LABEL),
      ...PRINCIPLES.flatMap((p) => [p.title, p.body]),
      ...LIMITS,
    ];
    expect(texts.filter((x) => !known(x))).toEqual([]);
  });

  it("explains every rule, also when it was applied across a line break or after a manual change", () => {
    const span = (ruleId: string, extra: Partial<Span> = {}): Span => ({
      start: 0,
      end: 1,
      type: "PERSON",
      detector: "rules",
      score: 0.9,
      status: "pending",
      ruleId,
      ...extra,
    });
    for (const { id } of RULES) {
      for (const s of [
        span(id),
        span(`repeat:wrapped.space:${id}`),
        span(id, { adjustedFrom: { detector: "rules", ruleId: id, score: 0.9 } }),
      ]) {
        const { source, detail, confidence } = explainSpan(s);
        for (const text of [source, detail, confidence]) {
          expect(known(text), text).toBe(true);
          expect(translate("es", text), text).not.toMatch(/\b(the|was|with|found)\b/i);
        }
      }
    }
  });

  it("keeps the variable parts of a sentence, and translates the names in it", () => {
    for (const [key, value] of Object.entries(ES)) {
      const slots = (s: string): string[] => (s.match(/\{\d\}/g) ?? []).sort();
      expect(slots(value), key).toEqual(slots(key));
    }
    expect(translate("es", "Covered 12 area(s) on 3 page(s).")).toBe(
      "Se han tapado 12 zona(s) en 3 página(s).",
    );
    expect(
      translate(
        "es",
        "dates, organizations stay in the text. Combinations like this can single a person out even without a name.",
      ),
    ).toMatch(/quedan fechas, organizaciones\./);
  });

  it.each(["lowercase", "uppercase"])("warns about text all in %s", (casing) => {
    const warning = `The text is all ${casing}, so names were read in Title Case. That worked on our test text but is less reliable on real text.`;
    expect(translate("es", warning)).toMatch(/^El texto está todo/);
  });

  it("leaves what it does not know as it is", () => {
    expect(translate("es", "ENOSPC: disk full")).toBe("ENOSPC: disk full");
    expect(translate("en", "{0} of {1}", 1, 2)).toBe("1 of 2");
  });

  it("remembers the choice", () => {
    expect(getLang()).toBe("en");
    setLang("es");
    expect(window.localStorage.getItem("pii-lens.language")).toBe("es");
    setLang("en");
  });
});
