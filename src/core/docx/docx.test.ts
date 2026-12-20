import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { editsFromSegments } from "../documents";
import { DEFAULT_MASK_CONFIG, withStrategy } from "../mask/config";
import { applyMask } from "../mask/operators";
import { mergeSpans } from "../merge";
import { RulesDetector } from "../rules";
import { loadDocx, withDeclaration } from "./index";
import { buildDocx, FIXTURE_SECRETS } from "./fixture";
import { openDocx, DocxError } from "./package";
import { applyToParagraph, type Paragraph } from "./paragraphs";

async function run(config = DEFAULT_MASK_CONFIG, seed = "t") {
  const doc = loadDocx("letter.docx", buildDocx());
  const spans = mergeSpans([...(await new RulesDetector().detect(doc.text))]);
  const masked = applyMask(doc.text, spans, config, { seed });
  const { edits, values } = editsFromSegments(masked.segments);
  const result = await doc.redact(edits, values);
  const files = unzipSync(result.bytes);
  const all = Object.entries(files)
    .filter(([n]) => /\.(xml|rels)$/.test(n))
    .map(([n, b]) => `${n}\n${strFromU8(b)}`)
    .join("\n");
  return { doc, result, files, all, masked };
}

describe("docx extraction", () => {
  it("reads text across parts, joins split runs, and skips deleted text", () => {
    const doc = loadDocx("x.docx", buildDocx());
    expect(doc.text).toContain("Mail maria.example@example.org now.");
    expect(doc.text).toContain("Confidential header@example.org");
    expect(doc.text).toContain("ask jonas@example.org");
    expect(doc.text).toContain("boxed@example.org");
    expect(doc.text).not.toContain("secret@deleted.example");
    expect(doc.notices.join(" ")).toMatch(/tracked deletion/);
    expect(doc.notices.join(" ")).toMatch(/embedded image/);
  });
});

describe("docx redaction", () => {
  it("removes every secret from every part of the output, not just the visible text", async () => {
    const { all, result } = await run();
    for (const [key, secret] of Object.entries(FIXTURE_SECRETS)) {
      expect(all, key).not.toContain(secret);
    }
    expect(all).not.toContain("link.person");
    expect(all).not.toContain("Acme Fixture Corp");
    expect(result.verification.ok).toBe(true);
  });

  it("replaces a value split across runs and keeps formatting of the runs", async () => {
    const { files } = await run();
    const xml = strFromU8(files["word/document.xml"] ?? new Uint8Array());
    expect(xml).toContain("Mail ");
    expect(xml).toContain("[EMAIL_1]");
    expect(xml).toContain("<w:b/>"); // bold runs survive
    expect((xml.match(/\[EMAIL_1\]/g) ?? []).length).toBe(2); // same value, same tag
    expect(xml).toContain("<w:tab/>");
    expect(xml).toContain("[PHONE_1]");
  });

  it("removes tracked deletions, author and date attributes, thumbnail and metadata", async () => {
    const { files, result } = await run();
    expect(files["docProps/thumbnail.jpeg"]).toBeUndefined();
    expect(strFromU8(files["_rels/.rels"] ?? new Uint8Array())).not.toContain("thumbnail");
    expect(strFromU8(files["word/document.xml"] ?? new Uint8Array())).not.toMatch(
      /w:author|w:date|delText|w:tooltip/,
    );
    expect(strFromU8(files["docProps/core.xml"] ?? new Uint8Array())).not.toContain("Jane");
    expect(strFromU8(files["word/_rels/document.xml.rels"] ?? new Uint8Array())).toContain(
      "redacted.invalid",
    );
    expect(result.notices.join(" ")).toMatch(/thumbnail/);
    expect(result.notices.join(" ")).toMatch(/embedded image/);
  });

  it("keeps the package a valid docx that can be loaded again", async () => {
    const { result } = await run();
    const again = loadDocx("again.docx", result.bytes);
    expect(again.text).toContain("[EMAIL_1]");
    expect(again.text).not.toContain("example.org");
    expect(result.filename).toBe("letter.redacted.docx");
  });

  it("supports substitutes and never writes the original back", async () => {
    const { all, result } = await run(
      withStrategy(DEFAULT_MASK_CONFIG, "EMAIL", { kind: "substitute" }),
    );
    expect(all).toMatch(/@example\.org/); // substitutes live on example.org
    expect(all).not.toContain("maria.example");
    expect(result.verification.ok).toBe(true);
  });

  it("is repeatable: exporting twice gives the same text", async () => {
    const doc = loadDocx("x.docx", buildDocx());
    const spans = mergeSpans([...(await new RulesDetector().detect(doc.text))]);
    const { edits, values } = editsFromSegments(
      applyMask(doc.text, spans, DEFAULT_MASK_CONFIG).segments,
    );
    const a = await doc.redact(edits, values);
    const b = await doc.redact(edits, values);
    expect(loadDocx("a", a.bytes).text).toBe(loadDocx("b", b.bytes).text);
  });

  it("flags an output that still contains a masked value (verification is real)", async () => {
    const doc = loadDocx("x.docx", buildDocx());
    // Claim a value was masked without editing it: the check must catch it.
    const result = await doc.redact([], ["maria.example@example.org"]);
    expect(result.verification.ok).toBe(false);
    expect(result.verification.message).toMatch(/still appear/);
  });
});

describe("docx attributes", () => {
  /** The fixture plus a field whose instruction holds an email, and a picture whose alt text does. */
  function withAttributes(): Uint8Array {
    const files = unzipSync(buildDocx());
    const xml = strFromU8(files["word/document.xml"] ?? new Uint8Array());
    const WP = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
    const extra =
      `<w:p><w:fldSimple w:instr=" HYPERLINK &quot;mailto:field.person@example.org&quot; "><w:r><w:t>field.person@example.org</w:t></w:r></w:fldSimple></w:p>` +
      `<w:p><w:r><w:drawing><wp:inline ${WP}><wp:docPr id="7" name="Picture 7" descr="Scan sent by alt.person@example.org"/></wp:inline></w:drawing></w:r></w:p>`;
    files["word/document.xml"] = strToU8(xml.replace("</w:body>", `${extra}</w:body>`));
    return zipSync(files);
  }

  it("removes masked values from attributes and personal data from alt text", async () => {
    const doc = loadDocx("a.docx", withAttributes());
    const spans = mergeSpans([...(await new RulesDetector().detect(doc.text))]);
    const masked = applyMask(doc.text, spans, DEFAULT_MASK_CONFIG, { seed: "t" });
    const { edits, values } = editsFromSegments(masked.segments);
    const result = await doc.redact(edits, values);
    const xml = strFromU8(unzipSync(result.bytes)["word/document.xml"] ?? new Uint8Array());
    expect(xml).not.toContain("field.person@example.org");
    expect(xml).not.toContain("alt.person@example.org");
    expect(xml).toContain("HYPERLINK"); // the field itself stays
    expect(result.verification.ok).toBe(true);
    expect(result.notices.join(" ")).toMatch(/attribute/);
  });
});

describe("docx inventory", () => {
  it("warns about chart and diagram parts, whose text is not analysed", () => {
    const files = unzipSync(buildDocx());
    files["word/charts/chart1.xml"] = strToU8("<c:chartSpace/>");
    const doc = loadDocx("c.docx", zipSync(files));
    expect(doc.notices.join(" ")).toMatch(/1 chart, diagram or building-block part/);
  });
});

describe("docx input safety", () => {
  it("rejects non-zip and non-word input", () => {
    expect(() => openDocx(new Uint8Array([1, 2, 3, 4]))).toThrow(DocxError);
  });

  it("rejects a zip that is not a Word document", async () => {
    const { zipSync, strToU8 } = await import("fflate");
    const bytes = zipSync({ "hello.txt": strToU8("hi") });
    expect(() => openDocx(bytes)).toThrow(/not a Word document/);
  });

  it("rejects an oversized file", () => {
    expect(() => openDocx(new Uint8Array(51 * 1024 * 1024))).toThrow(/larger than 50 MB/);
  });
});

describe("applyToParagraph", () => {
  const make = (texts: string[]): { paragraph: Paragraph; els: Element[] } => {
    const doc = new DOMParser().parseFromString("<r/>", "application/xml");
    const els = texts.map((t) => {
      const el = doc.createElement("t");
      el.textContent = t;
      return el;
    });
    return {
      paragraph: {
        start: 0,
        text: texts.join(""),
        pieces: els.map((el, i) => ({ el, text: texts[i] ?? "" })),
      },
      els,
    };
  };

  it("puts the replacement in the first run and clears the rest", () => {
    const { paragraph, els } = make(["ab", "cd", "ef"]);
    applyToParagraph(paragraph, [{ start: 1, end: 5, output: "X" }]);
    expect(els.map((e) => e.textContent)).toEqual(["aX", "", "f"]);
  });

  it("handles several edits and an edit at the very start and end", () => {
    const { paragraph, els } = make(["hello world"]);
    applyToParagraph(paragraph, [
      { start: 0, end: 5, output: "A" },
      { start: 6, end: 11, output: "B" },
    ]);
    expect(els[0]?.textContent).toBe("A B");
  });

  it("does nothing without edits", () => {
    const { paragraph, els } = make(["keep"]);
    applyToParagraph(paragraph, []);
    expect(els[0]?.textContent).toBe("keep");
  });
});

describe("withDeclaration", () => {
  it("writes exactly one declaration whether or not the serializer added one", () => {
    const plain = withDeclaration("<a/>");
    const chromium = withDeclaration('<?xml version="1.0" encoding="UTF-8" standalone="no"?><a/>');
    expect(plain).toBe(chromium);
    expect(plain.match(/<\?xml/g)).toHaveLength(1);
    expect(plain.endsWith("<a/>")).toBe(true);
    expect(
      new DOMParser()
        .parseFromString(chromium, "application/xml")
        .getElementsByTagName("parsererror"),
    ).toHaveLength(0);
  });
});
