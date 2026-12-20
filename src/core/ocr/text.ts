import type { OcrWord, PlacedWord } from "./types";

export interface OcrText {
  readonly text: string;
  readonly words: readonly PlacedWord[];
}

/**
 * Builds the text of a page from its words: a space between words of a line, a newline between
 * lines. Every word records its offsets, so a detected range maps back to the boxes to cover.
 */
export function buildOcrText(words: readonly OcrWord[], startAt = 0): OcrText {
  let text = "";
  const placed: PlacedWord[] = [];
  let line: number | null = null;
  for (const word of words) {
    const t = word.text.trim();
    if (t === "") continue;
    if (line !== null) text += word.line === line ? " " : "\n";
    line = word.line;
    placed.push({
      ...word,
      text: t,
      start: startAt + text.length,
      end: startAt + text.length + t.length,
    });
    text += t;
  }
  return { text, words: placed };
}
