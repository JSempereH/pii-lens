/**
 * Paragraph level view of WordprocessingML, with a mapping from text offsets
 * back to the individual `<w:t>` runs, so a masked value that is split across
 * runs (bold in the middle of a name, for example) is still replaced exactly.
 */
export const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export interface Piece {
  /** The `<w:t>` element, or null for characters we cannot edit (tab, line break). */
  readonly el: Element | null;
  readonly text: string;
}

export interface Paragraph {
  readonly pieces: readonly Piece[];
  /** Offset of the paragraph's first character in the part's text (the part text joins paragraphs with "\n"). */
  readonly start: number;
  readonly text: string;
}

const isW = (el: Element, name: string): boolean =>
  el.namespaceURI === W_NS && el.localName === name;

function nearestParagraph(el: Element): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) if (isW(p, "p")) return p;
  return null;
}

export function readParagraphs(
  doc: Document,
  startOffset = 0,
): { paragraphs: Paragraph[]; text: string } {
  const paragraphs: Paragraph[] = [];
  let offset = startOffset;
  for (const p of Array.from(doc.getElementsByTagNameNS(W_NS, "p"))) {
    const pieces: Piece[] = [];
    for (const el of Array.from(p.getElementsByTagName("*"))) {
      if (el.namespaceURI !== W_NS || nearestParagraph(el) !== p) continue;
      if (el.localName === "t" || el.localName === "instrText")
        pieces.push({ el, text: el.textContent });
      else if (el.localName === "tab") pieces.push({ el: null, text: "\t" });
      else if (el.localName === "br" || el.localName === "cr")
        pieces.push({ el: null, text: "\n" });
    }
    const text = pieces.map((x) => x.text).join("");
    paragraphs.push({ pieces, start: offset, text });
    offset += text.length + 1; // the joining "\n"
  }
  return { paragraphs, text: paragraphs.map((p) => p.text).join("\n") };
}

export interface LocalEdit {
  readonly start: number;
  readonly end: number;
  readonly output: string;
}

/**
 * Applies edits (in paragraph-local coordinates) to the `<w:t>` elements. The
 * replacement goes into the first editable run the value touches; the rest of
 * the value is removed from every run it spans. Formatting is untouched.
 */
export function applyToParagraph(paragraph: Paragraph, edits: readonly LocalEdit[]): void {
  if (edits.length === 0) return;
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  // Per piece: absolute start offset.
  let at = 0;
  const bounds = paragraph.pieces.map((p) => {
    const start = at;
    at += p.text.length;
    return { start, end: at };
  });

  const out = paragraph.pieces.map(() => "");
  const inserted = new Set<number>();
  paragraph.pieces.forEach((piece, i) => {
    const b = bounds[i];
    if (!b) return;
    let cursor = b.start;
    let result = "";
    for (const e of sorted) {
      if (e.end <= b.start || e.start >= b.end) continue;
      const from = Math.max(e.start, b.start);
      const to = Math.min(e.end, b.end);
      result += piece.text.slice(cursor - b.start, from - b.start);
      cursor = to;
      // The replacement goes to the first editable piece the edit touches.
      const key = sorted.indexOf(e);
      if (piece.el && !inserted.has(key) && firstEditable(paragraph, bounds, e) === i) {
        result += e.output;
        inserted.add(key);
      }
      if (!piece.el) result += piece.text.slice(from - b.start, to - b.start); // keep tabs and breaks
    }
    result += piece.text.slice(cursor - b.start);
    out[i] = result;
  });

  // An edit that starts in a non-editable piece and has no editable piece inside it
  // would be dropped; place its output in the nearest editable piece instead.
  sorted.forEach((e, key) => {
    if (inserted.has(key)) return;
    const target = paragraph.pieces.findIndex((p, i) => p.el && (bounds[i]?.end ?? 0) >= e.start);
    if (target >= 0) out[target] = (out[target] ?? "") + e.output;
  });

  paragraph.pieces.forEach((piece, i) => {
    if (!piece.el) return;
    piece.el.textContent = out[i] ?? "";
    piece.el.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
  });
}

function firstEditable(
  paragraph: Paragraph,
  bounds: readonly { start: number; end: number }[],
  e: LocalEdit,
): number {
  return paragraph.pieces.findIndex((p, i) => {
    const b = bounds[i];
    return p.el !== null && b !== undefined && b.end > e.start && b.start < e.end;
  });
}
