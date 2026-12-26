import { describe, expect, it } from "vitest";
import { OcrRulesDetector } from "../ocr/tolerant";
import { RulesDetector } from "./engine";

/**
 * The rules run on the main thread, so a pattern that backtracks badly would freeze the page
 * on a hostile or just unlucky paste. Each shape below targets a pattern family; the limit is
 * far above the real time (tens of milliseconds) and only catches super-linear blowups.
 */
const N = 100_000;
const SHAPES: Record<string, string> = {
  "one long digit run": "1".repeat(N),
  "digit groups": "12 ".repeat(N / 3),
  dots: ".".repeat(N),
  "at signs": "a@".repeat(N / 2),
  "email-like with no domain": "a.".repeat(N / 2) + "@",
  dashes: "-".repeat(N),
  slashes: "1/".repeat(N / 2),
  "a very long url": "http://" + "a".repeat(N),
  "iban-like": "ES" + "12 ".repeat(N / 3),
  pluses: "+".repeat(N),
  "spaced digits": "1 ".repeat(N / 2),
  "capitalized words after a title": "D. " + "Aa ".repeat(N / 3),
  "titles without a name": "D. ".repeat(N / 3),
  "streets without a number": "calle Real ".repeat(N / 11),
  "case words without a number": "expediente n.º ".repeat(N / 15),
  "letters after a code word": "CSV: " + "A".repeat(N),
  "capitalized words without a legal form": "Talleres ".repeat(N / 9),
  "capitalized words and particles": "Casa de la ".repeat(N / 11),
  "dotted initials": "A. ".repeat(N / 3),
  "courts without a place": "Juzgado de lo Social n.º 1 de ".repeat(N / 30),
  "institutions without a name": "Hospital Universitario de la ".repeat(N / 29),
  parentheses: "(".repeat(N),
};
const LIMIT_MS = 3000;

describe.each([
  ["rules", new RulesDetector()],
  ["OCR rules", new OcrRulesDetector()],
])("%s on hostile input", (_name, detector) => {
  for (const [label, text] of Object.entries(SHAPES)) {
    it(`stays fast on ${label}`, async () => {
      const start = performance.now();
      await detector.detect(text);
      expect(performance.now() - start).toBeLessThan(LIMIT_MS);
    });
  }
});
