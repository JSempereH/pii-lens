/**
 * Splits text into words the way BERT's basic tokenizer does, but keeps exact
 * character offsets. The transformers.js tokenizer does not expose offsets, so
 * we own the alignment: each word is tokenized on its own, which means every
 * word piece maps back to a known character range with no guessing.
 *
 * Rules (same as BERT BasicTokenizer):
 * - whitespace and control characters separate words and are dropped
 * - every punctuation or symbol character is its own word
 * - every CJK ideograph is its own word
 */
export interface Word {
  /** UTF-16 offset, inclusive. */
  readonly start: number;
  /** UTF-16 offset, exclusive. */
  readonly end: number;
}

const WHITESPACE = /^[\p{White_Space}]$/u;
const CONTROL = /^[\p{Cc}\p{Cf}\u{FFFD}]$/u;
const PUNCT_OR_SYMBOL = /^[\p{P}\p{S}]$/u;
const HAN = /^\p{Script=Han}$/u;

export function isPunctuationWord(text: string): boolean {
  return text !== "" && Array.from(text).every((c) => PUNCT_OR_SYMBOL.test(c));
}

export function pretokenize(text: string): Word[] {
  const words: Word[] = [];
  let runStart = -1;
  let index = 0;

  const flush = (end: number): void => {
    if (runStart >= 0) {
      words.push({ start: runStart, end });
      runStart = -1;
    }
  };

  for (const ch of text) {
    const next = index + ch.length;
    if (WHITESPACE.test(ch) || CONTROL.test(ch)) {
      flush(index);
    } else if (PUNCT_OR_SYMBOL.test(ch) || HAN.test(ch)) {
      flush(index);
      words.push({ start: index, end: next });
    } else if (runStart < 0) {
      runStart = index;
    }
    index = next;
  }
  flush(index);
  return words;
}
