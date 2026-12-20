/**
 * What an OCR engine hands back, in the pixels of the image it read. The engine itself
 * (tesseract.js) lives behind the `OcrEngine` interface so everything else is testable
 * with fakes and the library is only imported in one file.
 */
export interface OcrWord {
  readonly text: string;
  /** [x0, y0, x1, y1] in pixels, y down. */
  readonly box: readonly [number, number, number, number];
  /** 0 to 100. */
  readonly confidence: number;
  /** Words with the same line number are on one line of text. */
  readonly line: number;
}

export interface OcrPage {
  readonly width: number;
  readonly height: number;
  readonly words: readonly OcrWord[];
}

/** A word and where it sits in the text built from the page. */
export interface PlacedWord extends OcrWord {
  readonly start: number;
  readonly end: number;
}

export type OcrLanguage = "eng" | "spa" | "deu" | "fra";

/** An image file, or a canvas (typed loosely so this file needs no DOM types). */
export type OcrSource = Blob | object;

export interface OcrEngine {
  /** Reads an image (a PNG or JPEG file, or a canvas) in the given languages. */
  recognize(
    image: OcrSource,
    languages: readonly OcrLanguage[],
    options?: { readonly signal?: AbortSignal },
  ): Promise<OcrPage>;
  terminate(): Promise<void>;
}
