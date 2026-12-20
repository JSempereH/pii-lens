import { DEFAULT_MASK_CONFIG } from "./mask/config";
import { applyMask } from "./mask/operators";
import { mergeSpans } from "./merge";
import { findRuleSpans } from "./rules/engine";
import { SAMPLE_TEXT } from "./sample";

/** Everything in the sample that the rules layer is expected to catch. */
const SENSITIVE = [
  "maria.example@example.org",
  "+34 612 345 678",
  "14.03.1985",
  "65929970489",
  "030 12345678",
  "April 3, 1990",
  "07700 900123",
  "SW1A 1AA",
  "ES91 2100 0418 4502 0005 1332",
  "4111 1111 1111 1111",
  "12345678Z",
  "X1234567L",
  "A58818501",
  "192.168.10.24",
  "2001:db8::1",
  "https://example.org/u/maria?id=7",
  "3 de abril de 2025",
  "28001 Madrid",
];

describe("synthetic sample", () => {
  const spans = mergeSpans(findRuleSpans(SAMPLE_TEXT));
  const found = spans.map((s) => SAMPLE_TEXT.slice(s.start, s.end));

  it.each(SENSITIVE)("detects %s", (value) => {
    expect(found).toContain(value);
  });

  it("finds nothing else (no false alarms in the demo)", () => {
    expect(found.filter((f) => !SENSITIVE.includes(f))).toEqual([]);
  });

  it("leaves none of the detected values in the masked output", () => {
    const { output } = applyMask(SAMPLE_TEXT, spans, DEFAULT_MASK_CONFIG);
    for (const value of SENSITIVE) expect(output).not.toContain(value);
  });
});
