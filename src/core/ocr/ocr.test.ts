import { describe, expect, it } from "vitest";
import { mergeSpans } from "../merge";
import { boxesForRanges, PAD_RATIO } from "./boxes";
import { buildOcrText } from "./text";
import {
  findOcrSpans,
  OcrRulesDetector,
  repairDigits,
  squeezeStrayPunctuation,
  unwrapLines,
} from "./tolerant";
import type { OcrWord } from "./types";

const word = (text: string, x: number, line: number, h = 30): OcrWord => ({
  text,
  box: [x, 100 + line * 50, x + 10 * text.length, 100 + line * 50 + h],
  confidence: 90,
  line,
});

describe("buildOcrText", () => {
  it("puts a space inside a line and a newline between lines, and records offsets", () => {
    const { text, words } = buildOcrText([
      word("Hola", 0, 0),
      word("Ana", 60, 0),
      word("Vive", 0, 1),
    ]);
    expect(text).toBe("Hola Ana\nVive");
    expect(words.map((w) => text.slice(w.start, w.end))).toEqual(["Hola", "Ana", "Vive"]);
  });
  it("drops empty words and trims", () => {
    const { text } = buildOcrText([word(" ", 0, 0), word("x ", 5, 0)]);
    expect(text).toBe("x");
  });
  it("can start at an offset, for a page in a longer document", () => {
    const { words } = buildOcrText([word("ab", 0, 0)], 100);
    expect([words[0]?.start, words[0]?.end]).toEqual([100, 102]);
  });
});

describe("boxesForRanges", () => {
  const { words } = buildOcrText([
    word("Call", 0, 0),
    word("612", 60, 0),
    word("345", 120, 0),
    word("now", 180, 0),
  ]);
  it("covers every word a range touches, padded, and nothing else", () => {
    const boxes = boxesForRanges(words, [{ start: 5, end: 12 }]);
    expect(boxes).toHaveLength(2);
    const pad = PAD_RATIO * 30;
    expect(boxes[0]).toEqual([60 - pad, 100 - pad, 90 + pad, 130 + pad]);
  });
  it("never pads less than a couple of pixels", () => {
    const tiny = buildOcrText([word("a", 0, 0, 4)]).words;
    expect(boxesForRanges(tiny, [{ start: 0, end: 1 }])[0]).toEqual([-2, 98, 12, 106]);
  });
});

describe("repairs", () => {
  it("turns look-alike letters in digit-like tokens back into digits", () => {
    expect(repairDigits("DEO9 5298 51l5 59B2")).toBe("DE09 5298 5115 5982");
    expect(repairDigits("tel O151 16447744")).toBe("tel 0151 16447744");
  });
  it("leaves ordinary words and real identifiers alone", () => {
    const text = "Soho Illinois ES91 2100 A58818501 Sie";
    expect(repairDigits(text)).toBe(text);
  });
  it("keeps the length of the text, so ranges and boxes still line up", () => {
    const text = "IBAN DEO9 5298 5l15\nnext";
    expect(repairDigits(unwrapLines(text))).toHaveLength(text.length);
  });
});

describe("squeezeStrayPunctuation", () => {
  it("drops dots and commas inside a long run of digit tokens and maps back to the original", () => {
    const text = "Card 4111 11.11 1111. 1111 end";
    const { text: out, map } = squeezeStrayPunctuation(text);
    expect(out).toBe("Card 4111 1111 1111 1111 end");
    expect(text[map[out.indexOf("1111 end")] ?? 0]).toBe("1");
    expect(map).toHaveLength(out.length);
  });
  it("leaves numbers in prose alone", () => {
    for (const text of ["Pi is 3.14 and e is 2.71", "Total 1,234.56 EUR", "see 12.5 and 3,5 only"])
      expect(squeezeStrayPunctuation(text).text).toBe(text);
  });
  it("does not join digit tokens across a line break", () => {
    const text = "1234.5678 9012\n34.56";
    expect(squeezeStrayPunctuation(text).text).toBe("12345678 9012\n34.56");
  });
});

describe("findOcrSpans", () => {
  const found = (text: string): string[] =>
    mergeSpans(findOcrSpans(text)).map((s) => text.slice(s.start, s.end));

  it("finds an IBAN whose check digits were read as a letter", () => {
    expect(found("IBAN DEO9 5298 5115 5982 9994 17 bis")).toContain(
      "DE09 5298 5115 5982 9994 17".replace("09", "O9"),
    );
  });
  it("finds a card number with dots OCR added, and covers it in the original text", () => {
    const text = "Card 4111 11.11 1111. 1111 expires 12/2030";
    const spans = mergeSpans(findOcrSpans(text));
    const card = spans.find((s) => s.type === "CREDIT_CARD");
    expect(card).toBeDefined();
    expect(text.slice(card?.start, card?.end)).toBe("4111 11.11 1111. 1111");
  });
  it("finds an IBAN or a phone number wrapped over two lines", () => {
    expect(found("IBAN ES91 2100 0418 4502\n0005 1332 ok")).toContain(
      "ES91 2100 0418 4502\n0005 1332",
    );
    expect(found("Tel +34 678\n194 359 fin")).toContain("+34 678\n194 359");
  });
  it("finds an email whose @ was misread or spaced", () => {
    expect(found("mail pablo.ibez88Wexample.org fin")).toContain("pablo.ibez88Wexample.org");
    expect(found("mail miguel.ibez74(Wcorp.example.net fin").join("|")).toContain(
      "miguel.ibez74(Wcorp.example.net",
    );
    expect(found("mail liam.harris68 @example.com fin")).toContain("liam.harris68 @example.com");
    expect(found("mail elena.castillo82( mail.test fin")).toContain("elena.castillo82( mail.test");
  });
  it("does not invent findings in ordinary text", () => {
    expect(found("The report was sent to the client yesterday. Soho Illinois 2024.")).toEqual([]);
    expect(found("Visit example.com or shop.co.uk today")).toEqual([]);
  });
  it("does not change what the normal rules find", () => {
    expect(found("mail a@example.org tel +34 612 345 678")).toEqual(
      expect.arrayContaining(["a@example.org", "+34 612 345 678"]),
    );
  });
});

describe("OcrRulesDetector", () => {
  it("is a rules layer with its own id and version", async () => {
    const d = new OcrRulesDetector();
    expect(d.kind).toBe("rules");
    expect(d.id).toBe("rules.ocr");
    expect(d.version).toContain("ocr");
    expect((await d.detect("a@example.org")).map((s) => s.type)).toContain("EMAIL");
  });
});
