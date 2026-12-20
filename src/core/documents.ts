import type { OcrPageRef, TextRun } from "./pdf/geometry";
/**
 * Shared shapes for file formats that are redacted in place (DOCX) or by
 * rasterizing (PDF). The text of a loaded document is what the detectors see;
 * `redact` receives edits in that text's coordinates.
 */
export interface RedactionEdit {
  readonly start: number;
  readonly end: number;
  /** Replacement text. Formats that cannot hold text (PDF) ignore it and draw a box. */
  readonly output: string;
}

export interface RedactionResult {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mime: string;
  readonly filename: string;
  /** What was changed or could not be handled. Shown to the user. */
  readonly notices: readonly string[];
  /** Result of the automatic check that masked values are gone from the output. */
  readonly verification: { readonly ok: boolean; readonly message: string };
  /** JPEG images of the redacted pages (PDF only), so the result can be checked by eye. */
  readonly previews?: readonly Uint8Array<ArrayBuffer>[];
  /** Page numbers (1-based) of `previews`, when they are not simply the first pages. */
  readonly previewPages?: readonly number[];
}

/** Options of `redact` that only some formats understand. */
export interface RedactOptions {
  /** PDF only: copy pages that were analysed and have no finding unchanged, instead of rebuilding them as images. */
  readonly keepUntouchedPages?: boolean;
}

/** Where the text of a PDF sits on its pages, so a viewer can draw and edit the boxes. */
export interface PdfLayout {
  /** The original file. The viewer opens its own copy, the loader keeps no document open. */
  readonly bytes: Uint8Array;
  readonly runs: readonly TextRun[];
  readonly ocrPages: readonly OcrPageRef[];
}

export interface LoadedDocument {
  readonly kind: "docx" | "pdf" | "image";
  /** True when some or all of the text was read by OCR, so it may contain misread characters. */
  readonly ocr?: boolean;
  readonly name: string;
  /** PDF only: the geometry behind the text. */
  readonly pdf?: PdfLayout;
  /** The text the detectors analyse. Offsets in edits refer to it. */
  readonly text: string;
  /** Things to tell the user before they rely on the output. */
  readonly notices: readonly string[];
  /**
   * @param edits non-overlapping edits in `text` coordinates
   * @param maskedValues the original values being masked, for the residue check
   */
  redact(
    edits: readonly RedactionEdit[],
    maskedValues: readonly string[],
    options?: RedactOptions,
  ): Promise<RedactionResult>;
}

export const MAX_DOCX_BYTES = 50 * 1024 * 1024;
export const MAX_PDF_BYTES = 100 * 1024 * 1024;
export const MAX_PDF_PAGES = 400;
/** OCR is slow, so a scanned PDF is read up to this many pages. */
export const MAX_OCR_PAGES = 60;

/** Converts masked segments of `applyMask` into edits in text coordinates. */
export function editsFromSegments(
  segments: readonly { kind: "text" | "masked"; original: string; output: string }[],
): { edits: RedactionEdit[]; values: string[] } {
  const edits: RedactionEdit[] = [];
  const values: string[] = [];
  let cursor = 0;
  for (const s of segments) {
    const end = cursor + s.original.length;
    if (s.kind === "masked") {
      edits.push({ start: cursor, end, output: s.output });
      values.push(s.original);
    }
    cursor = end;
  }
  return { edits, values };
}

/** True when `value` still occurs in `haystack` as a whole word, ignoring case. */
export function containsWord(haystack: string, value: string): boolean {
  const v = value.trim();
  if (v.length < 2) return false;
  const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(String.raw`(?<![\p{L}\p{N}_])${escaped}(?![\p{L}\p{N}_])`, "iu").test(haystack);
}
