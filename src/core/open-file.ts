import type { LoadedDocument } from "./documents";

export interface OpenOptions {
  /** Called with a short status line during slow steps (OCR). */
  readonly onProgress?: (message: string) => void;
  readonly signal?: AbortSignal;
}

const IMAGE = /\.(png|jpe?g|webp|bmp)$/i;

export type Opened =
  | { readonly kind: "text"; readonly name: string; readonly text: string }
  | { readonly kind: "document"; readonly document: LoadedDocument };

export const MAX_TEXT_BYTES = 5 * 1024 * 1024;

/**
 * Reads a file the user chose, entirely in memory. Format is decided by the
 * extension, then validated by the loader (a .docx that is not a zip is rejected).
 */
export async function openFile(file: File, options: OpenOptions = {}): Promise<Opened> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".docx")) {
    const { loadDocx } = await import("./docx");
    return {
      kind: "document",
      document: loadDocx(file.name, new Uint8Array(await file.arrayBuffer())),
    };
  }
  if (lower.endsWith(".pdf")) {
    const { loadPdf } = await import("./pdf/browser");
    return {
      kind: "document",
      document: await loadPdf(file.name, new Uint8Array(await file.arrayBuffer()), options),
    };
  }
  if (IMAGE.test(lower) || /^image\/(png|jpeg|webp|bmp)$/.test(file.type)) {
    options.onProgress?.("Reading the image with OCR…");
    const { loadImage } = await import("./ocr/image-browser");
    return { kind: "document", document: await loadImage(file.name, file, options.signal) };
  }
  if (lower.endsWith(".txt") || lower.endsWith(".md") || file.type.startsWith("text/")) {
    if (file.size > MAX_TEXT_BYTES) throw new Error("Text files are limited to 5 MB.");
    return { kind: "text", name: file.name, text: await file.text() };
  }
  throw new Error("Supported files: .txt, .docx, .pdf and images (.png, .jpg, .webp).");
}
