import {
  containsWord,
  type LoadedDocument,
  type RedactionEdit,
  type RedactionResult,
} from "../documents";
import { boxesForRanges, type Box } from "./boxes";
import { buildOcrText } from "./text";
import type { OcrEngine, OcrLanguage, OcrSource } from "./types";

/**
 * A raster image the redaction can draw on. The browser implementation uses a canvas; tests use
 * a fake, so the orchestration here is covered without a DOM.
 */
export interface Raster {
  readonly width: number;
  readonly height: number;
  /** What the OCR engine reads. */
  readonly source: OcrSource;
  blackOut(boxes: readonly Box[]): void;
  /** Encodes the image as PNG. Re-encoding drops EXIF and any other metadata. */
  toPng(): Promise<Uint8Array<ArrayBuffer>>;
  /** A JPEG for the preview. */
  toJpeg(): Promise<Uint8Array<ArrayBuffer>>;
}

export interface ImageDeps {
  readonly decode: (file: Blob) => Promise<Raster>;
  readonly engine: OcrEngine;
  readonly languages: readonly OcrLanguage[];
  readonly signal?: AbortSignal;
}

export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;

export class ImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageError";
  }
}

/**
 * Loads a photo or scan: reads it with OCR, and redacts by drawing black boxes over the words
 * that carry masked values. The output is a new PNG, so no metadata survives, and it is read
 * again with OCR to check that none of the masked values can be read.
 */
export async function loadImageDocument(
  name: string,
  file: Blob,
  deps: ImageDeps,
): Promise<LoadedDocument> {
  if (file.size > MAX_IMAGE_BYTES) throw new ImageError("The image is larger than 30 MB.");
  let raster: Raster;
  try {
    raster = await deps.decode(file);
  } catch {
    throw new ImageError("This file could not be read as an image.");
  }
  const page = await deps.engine.recognize(
    raster.source,
    deps.languages,
    deps.signal ? { signal: deps.signal } : undefined,
  );
  const read = buildOcrText(page.words);
  const notices = ["Read with OCR, which can misread characters. Check the result by eye."];
  if (read.words.length === 0) {
    notices.unshift("No text was found in the image.");
  }

  return {
    kind: "image",
    name,
    ocr: true,
    text: read.text,
    notices,
    redact: async (
      edits: readonly RedactionEdit[],
      maskedValues: readonly string[],
    ): Promise<RedactionResult> => {
      const target = await deps.decode(file);
      const boxes = boxesForRanges(read.words, edits);
      target.blackOut(boxes);
      const png = await target.toPng();
      const preview = await target.toJpeg();

      // Read the OUTPUT back, not our in-memory state.
      let verification: RedactionResult["verification"];
      try {
        const again = await deps.decode(new Blob([png], { type: "image/png" }));
        const reread = await deps.engine.recognize(
          again.source,
          deps.languages,
          deps.signal ? { signal: deps.signal } : undefined,
        );
        const text = buildOcrText(reread.words).text;
        const leaks = maskedValues.filter((v) => containsWord(text, v)).length;
        verification =
          leaks === 0
            ? {
                ok: true,
                message: `Checked: reading the output again with OCR finds none of the ${String(new Set(maskedValues.map((v) => v.toLowerCase())).size)} masked values. OCR can miss things, so look at the image too.`,
              }
            : {
                ok: false,
                message: `${String(leaks)} masked value(s) can still be read in the output. Do not share it.`,
              };
      } catch {
        verification = { ok: false, message: "The output could not be checked. Do not share it." };
      }

      return {
        bytes: png,
        mime: "image/png",
        filename: name.replace(/\.[a-z0-9]+$/i, "") + ".redacted.png",
        notices: [
          `Covered ${String(boxes.length)} word(s). The file is a new PNG without metadata.`,
        ],
        verification,
        previews: [preview],
      };
    },
  };
}
