import { strFromU8, unzipSync, type Unzipped } from "fflate";
import { MAX_DOCX_BYTES } from "../documents";

const MAX_ENTRIES = 5_000;
const MAX_UNCOMPRESSED = 300 * 1024 * 1024;

export class DocxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocxError";
  }
}

/** Opens a .docx (a zip) with limits against zip bombs and non-Word files. */
export function openDocx(bytes: Uint8Array): Unzipped {
  if (bytes.byteLength > MAX_DOCX_BYTES) throw new DocxError("The file is larger than 50 MB.");
  let total = 0;
  let entries = 0;
  let files: Unzipped;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        entries++;
        total += f.originalSize;
        if (entries > MAX_ENTRIES || total > MAX_UNCOMPRESSED) {
          throw new DocxError("The file looks like a zip bomb (too many or too large entries).");
        }
        return true;
      },
    });
  } catch (err) {
    if (err instanceof DocxError) throw err;
    throw new DocxError("This is not a valid .docx file.");
  }
  if (!files["word/document.xml"] || !files["[Content_Types].xml"]) {
    throw new DocxError("This zip is not a Word document (word/document.xml is missing).");
  }
  return files;
}

export const text = (files: Unzipped, name: string): string =>
  strFromU8(files[name] ?? new Uint8Array());
