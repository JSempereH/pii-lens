import { strFromU8, strToU8, zipSync, type Unzipped } from "fflate";
import {
  containsWord,
  type LoadedDocument,
  type RedactionEdit,
  type RedactionResult,
} from "../documents";
import { findRuleSpans } from "../rules";
import { openDocx, text as partText } from "./package";
import {
  applyToParagraph,
  readParagraphs,
  W_NS,
  type LocalEdit,
  type Paragraph,
} from "./paragraphs";

const TEXT_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments\w*)\.xml$/;
const MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function order(name: string): number {
  if (name === "word/document.xml") return 0;
  if (name.includes("header")) return 1;
  if (name.includes("footer")) return 2;
  if (/footnotes|endnotes/.test(name)) return 3;
  return 4;
}

function parse(xml: string, name: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const problem = doc.getElementsByTagName("parsererror")[0];
  if (problem) {
    const detail = problem.textContent.replace(/\s+/g, " ").trim().slice(0, 160);
    throw new Error(`Could not parse ${name}. ${detail}`);
  }
  return doc;
}

/**
 * Exactly one XML declaration. Browsers differ: Chromium's XMLSerializer writes
 * its own declaration, jsdom's does not, and two declarations are invalid XML.
 */
export function withDeclaration(serialized: string): string {
  return XML_DECL + serialized.replace(/^\s*<\?xml[^>]*\?>\s*/, "");
}

const serialize = (doc: Document): Uint8Array<ArrayBuffer> =>
  new Uint8Array(strToU8(withDeclaration(new XMLSerializer().serializeToString(doc))));

interface PartView {
  readonly name: string;
  readonly doc: Document;
  readonly paragraphs: Paragraph[];
  readonly length: number;
}

interface Extraction {
  readonly parts: PartView[];
  readonly text: string;
  readonly removedDeletions: number;
}

/** Parses the text parts of a package. Deterministic: the same bytes give the same text. */
function extract(files: Unzipped): Extraction {
  const names = Object.keys(files)
    .filter((n) => TEXT_PARTS.test(n))
    .sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const parts: PartView[] = [];
  let removed = 0;
  let offset = 0;
  const texts: string[] = [];
  for (const name of names) {
    const doc = parse(partText(files, name), name);
    // Deleted tracked changes are still in the file but invisible. They are removed, not masked.
    for (const tag of ["del", "moveFrom"]) {
      for (const el of Array.from(doc.getElementsByTagNameNS(W_NS, tag))) {
        if (el.parentNode?.nodeName === "w:rPr" || el.parentElement?.localName === "rPr") continue; // paragraph mark flag
        el.remove();
        removed++;
      }
    }
    const { paragraphs, text } = readParagraphs(doc, offset);
    parts.push({ name, doc, paragraphs, length: text.length });
    texts.push(text);
    offset += text.length + 1;
  }
  return { parts, text: texts.join("\n"), removedDeletions: removed };
}

const PERSONAL_ATTRS = ["author", "initials", "date", "tooltip"];

/** Removes who-wrote-it and when from tracked changes and comments. Returns how many were cleared. */
function stripPersonalAttributes(doc: Document): number {
  let n = 0;
  for (const el of Array.from(doc.getElementsByTagName("*"))) {
    for (const a of Array.from(el.attributes)) {
      const local = a.localName;
      const isW = a.namespaceURI === W_NS || a.namespaceURI?.includes("office/word");
      if (isW && PERSONAL_ATTRS.includes(local)) {
        el.removeAttributeNode(a);
        n++;
      }
    }
  }
  return n;
}

const CLEAR_CORE = [
  "creator",
  "lastModifiedBy",
  "title",
  "subject",
  "keywords",
  "description",
  "category",
  "contentStatus",
  "lastPrinted",
  "created",
  "modified",
  "revision",
  "identifier",
  "language",
  "version",
];
const CLEAR_APP = [
  "Company",
  "Manager",
  "HyperlinkBase",
  "Template",
  "TotalTime",
  "Application",
  "AppVersion",
  "DocSecurity",
];

function blankMetadata(files: Unzipped, notices: string[]): void {
  const blank = (name: string, tags: readonly string[]): void => {
    const f = files[name];
    if (!f) return;
    const doc = parse(strFromU8(f), name);
    let cleared = 0;
    for (const el of Array.from(doc.getElementsByTagName("*"))) {
      if (tags.includes(el.localName) && el.textContent !== "") {
        el.textContent = "";
        cleared++;
      }
    }
    files[name] = serialize(doc);
    if (cleared > 0) notices.push(`Cleared ${String(cleared)} metadata field(s) in ${name}.`);
  };
  blank("docProps/core.xml", CLEAR_CORE);
  blank("docProps/app.xml", CLEAR_APP);
  if (files["docProps/custom.xml"]) {
    const doc = parse(strFromU8(files["docProps/custom.xml"]), "custom.xml");
    for (const el of Array.from(doc.documentElement.children)) el.remove();
    files["docProps/custom.xml"] = serialize(doc);
    notices.push("Removed custom document properties.");
  }
  if (files["word/people.xml"]) {
    const doc = parse(strFromU8(files["word/people.xml"]), "people.xml");
    for (const el of Array.from(doc.documentElement.children)) el.remove();
    files["word/people.xml"] = serialize(doc);
    notices.push("Removed the list of people who edited the document.");
  }
  // The thumbnail is a picture of page one, so it shows the text we are masking.
  for (const name of Object.keys(files)) {
    if (name.startsWith("docProps/thumbnail.")) {
      Reflect.deleteProperty(files, name);
      const rels = files["_rels/.rels"];
      if (rels) {
        const doc = parse(strFromU8(rels), "_rels/.rels");
        for (const r of Array.from(doc.getElementsByTagName("Relationship"))) {
          if ((r.getAttribute("Target") ?? "").includes("thumbnail")) r.remove();
        }
        files["_rels/.rels"] = serialize(doc);
      }
      notices.push("Removed the page preview thumbnail.");
    }
  }
}

/** Attributes that hold free text a person typed: alt text and titles of pictures and shapes. */
const DESCRIPTIVE_ATTRS = new Set(["descr", "title", "alt"]);
/**
 * Attributes that can carry free text. Only these are touched: the others are structure (sizes,
 * ids, styles), and cutting a masked "2024" out of `w:w="2024"` would break the file.
 */
const TEXT_ATTRS = new Set([
  ...DESCRIPTIVE_ATTRS,
  "instr",
  "tooltip",
  "anchor",
  "docLocation",
  "name",
]);

/**
 * Attributes are not text, so detection never sees them, but some carry the same values: a field
 * instruction (`w:instr="HYPERLINK mailto:..."`) repeats the email it shows, and the alt text of a
 * picture is whatever someone typed. Masked values are cut out of every attribute, and alt text or
 * titles that look personal by themselves (an email, a phone, an ID) are cleared.
 */
function scrubAttributes(doc: Document, values: readonly string[]): number {
  const patterns = [...new Set(values.map((v) => v.trim()).filter((v) => v.length >= 2))].map(
    (v) =>
      new RegExp(
        String.raw`(?<![\p{L}\p{N}_])${v.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}(?![\p{L}\p{N}_])`,
        "giu",
      ),
  );
  let n = 0;
  for (const el of Array.from(doc.getElementsByTagName("*"))) {
    for (const a of Array.from(el.attributes)) {
      if (!TEXT_ATTRS.has(a.localName) || a.value.length < 2) continue;
      let value = a.value;
      for (const re of patterns) value = value.replace(re, "redacted");
      if (DESCRIPTIVE_ATTRS.has(a.localName) && findRuleSpans(value).length > 0) value = "";
      if (value !== a.value) {
        a.value = value;
        n++;
      }
    }
  }
  return n;
}

/** The free-text attribute values of a part, for the verification of the output. */
function attributeText(doc: Document): string {
  const out: string[] = [];
  for (const el of Array.from(doc.getElementsByTagName("*")))
    for (const a of Array.from(el.attributes)) if (TEXT_ATTRS.has(a.localName)) out.push(a.value);
  return out.join("\n");
}

/** External link targets can hold emails and URLs. Targets that contain a masked value are neutralized. */
function neutralizeLinks(files: Unzipped, values: readonly string[], notices: string[]): void {
  let changed = 0;
  for (const name of Object.keys(files)) {
    if (!/^word\/_rels\/.*\.rels$/.test(name)) continue;
    const doc = parse(partText(files, name), name);
    for (const r of Array.from(doc.getElementsByTagName("Relationship"))) {
      if (r.getAttribute("TargetMode") !== "External") continue;
      let target = r.getAttribute("Target") ?? "";
      try {
        target = decodeURIComponent(target);
      } catch {
        // Keep the raw target when it is not valid percent-encoding.
      }
      target = target.replace(/^mailto:/i, "");
      // Besides masked values, anything that is not a plain URL (an email, a phone, an ID in the link).
      const personal = findRuleSpans(target).some((span) => span.type !== "URL");
      const masked = values.some(
        (v) => v.trim().length > 1 && target.toLowerCase().includes(v.trim().toLowerCase()),
      );
      if (personal || masked) {
        r.setAttribute("Target", "https://redacted.invalid/");
        changed++;
      }
    }
    files[name] = serialize(doc);
  }
  if (changed > 0)
    notices.push(`Replaced ${String(changed)} link target(s) that contained masked values.`);
}

function inventory(files: Unzipped): string[] {
  const out: string[] = [];
  const media = Object.keys(files).filter((n) => n.startsWith("word/media/")).length;
  const embedded = Object.keys(files).filter((n) => n.startsWith("word/embeddings/")).length;
  const custom = Object.keys(files).filter((n) => n.startsWith("customXml/")).length;
  // Parts with their own text that is not read: chart labels and data, SmartArt, building blocks.
  const charts = Object.keys(files).filter((n) =>
    /^word\/(charts|diagrams|glossary)\/[^/]+\.xml$/.test(n),
  ).length;
  if (media > 0)
    out.push(
      `${String(media)} embedded image(s) are kept as they are. Text inside images is not detected or masked.`,
    );
  if (embedded > 0)
    out.push(`${String(embedded)} embedded object(s) are kept as they are and are not analysed.`);
  if (charts > 0)
    out.push(
      `${String(charts)} chart, diagram or building-block part(s) are kept as they are. Their text is not analysed or masked.`,
    );
  if (custom > 0)
    out.push(`${String(custom)} custom XML part(s) are kept as they are and are not analysed.`);
  return out;
}

export function loadDocx(name: string, bytes: Uint8Array): LoadedDocument {
  const original = openDocx(bytes);
  const first = extract(structuredCloneFiles(original));
  const notices = [...inventory(original)];
  if (first.removedDeletions > 0) {
    notices.unshift(
      `${String(first.removedDeletions)} tracked deletion(s) will be removed from the output, not masked.`,
    );
  }

  return {
    kind: "docx",
    name,
    text: first.text,
    notices,
    redact: (edits, maskedValues) => Promise.resolve(redact(name, original, edits, maskedValues)),
  };
}

function structuredCloneFiles(files: Unzipped): Unzipped {
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.slice()]));
}

function redact(
  name: string,
  original: Unzipped,
  edits: readonly RedactionEdit[],
  maskedValues: readonly string[],
): RedactionResult {
  const files = structuredCloneFiles(original);
  const notices: string[] = [];
  const view = extract(files);
  if (view.removedDeletions > 0)
    notices.push(`Removed ${String(view.removedDeletions)} tracked deletion(s).`);

  const emitted = new Set<number>();
  let personal = 0;
  let scrubbed = 0;
  for (const part of view.parts) {
    for (const p of part.paragraphs) {
      const pEnd = p.start + p.text.length;
      const local: LocalEdit[] = [];
      edits.forEach((e, k) => {
        if (e.end <= p.start || e.start >= pEnd) return;
        local.push({
          start: Math.max(e.start, p.start) - p.start,
          end: Math.min(e.end, pEnd) - p.start,
          output: emitted.has(k) ? "" : e.output,
        });
        emitted.add(k);
      });
      applyToParagraph(p, local);
    }
    personal += stripPersonalAttributes(part.doc);
    scrubbed += scrubAttributes(part.doc, maskedValues);
    files[part.name] = serialize(part.doc);
  }
  if (scrubbed > 0)
    notices.push(
      `Cleaned ${String(scrubbed)} attribute(s) (field instructions, alt text) that held a masked or personal value.`,
    );
  if (personal > 0)
    notices.push(
      `Removed author, initials and date from ${String(personal)} tracked change or comment attribute(s).`,
    );

  blankMetadata(files, notices);
  neutralizeLinks(files, maskedValues, notices);
  notices.push(...inventory(files));

  // Verification reads the OUTPUT back, not our in-memory state.
  const output = zipSync(files, { level: 6 });
  const again = openDocx(output);
  const reread = extract(again);
  const surface = [
    reread.text,
    ...reread.parts.map((p) => attributeText(p.doc)),
    ...[
      "docProps/core.xml",
      "docProps/app.xml",
      "docProps/custom.xml",
      "_rels/.rels",
      "word/_rels/document.xml.rels",
    ].map((n) => partText(again, n)),
  ].join("\n");
  const leaks = maskedValues.filter((v) => containsWord(surface, v)).length;
  const verification =
    leaks === 0
      ? {
          ok: true,
          message: `Verified: none of the ${String(new Set(maskedValues.map((v) => v.toLowerCase())).size)} masked values appears in the output text, headers, comments, metadata or links.`,
        }
      : {
          ok: false,
          message: `${String(leaks)} masked value(s) still appear in the output. Do not share it.`,
        };

  return {
    bytes: new Uint8Array(output),
    mime: MIME,
    filename: name.replace(/\.docx$/i, "") + ".redacted.docx",
    notices,
    verification,
  };
}
