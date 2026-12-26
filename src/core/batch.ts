import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import {
  containsWord,
  editsFromSegments,
  type LoadedDocument,
  type RedactionResult,
} from "./documents";
import type { MaskSegment } from "./mask/operators";
import type { Opened } from "./open-file";
import { findRuleSpans } from "./rules";

/** Limits of one batch. Every document stays in memory until the batch is closed. */
export const MAX_BATCH_FILES = 100;
export const MAX_BATCH_BYTES = 300 * 1024 * 1024;

const SUPPORTED = /\.(?:txt|md|docx|pdf|png|jpe?g|webp|bmp)$/i;

export interface BatchFiles {
  readonly files: readonly File[];
  /** Names that were left out because the app cannot read them. */
  readonly skipped: readonly string[];
}

/** The files to work on: the ones chosen, with ZIP files opened. */
export async function expandFiles(chosen: readonly File[]): Promise<BatchFiles> {
  const files: File[] = [];
  const skipped: string[] = [];
  let bytes = 0;
  const count = (size: number): void => {
    bytes += size;
    if (bytes > MAX_BATCH_BYTES)
      throw new Error("The files are too large for one batch (300 MB in total). Split them.");
  };
  const add = (file: File): void => {
    files.push(file);
    if (files.length > MAX_BATCH_FILES)
      throw new Error("Too many files for one batch (100 at most). Split them.");
  };
  for (const file of chosen) {
    if (!/\.zip$/i.test(file.name)) {
      if (SUPPORTED.test(file.name)) {
        count(file.size);
        add(file);
      } else skipped.push(file.name);
      continue;
    }
    count(file.size);
    let entries: Record<string, Uint8Array>;
    // Sizes are checked before anything is unpacked, so a small ZIP cannot fill the memory.
    let tooLarge: unknown;
    try {
      entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
        filter: (f) => {
          if (f.name.endsWith("/")) return false;
          if (!SUPPORTED.test(f.name) || /(?:^|\/)(?:\.[^./]|__MACOSX\/)/.test(f.name)) {
            skipped.push(f.name);
            return false;
          }
          try {
            count(f.originalSize);
          } catch (e) {
            tooLarge = e;
          }
          return tooLarge === undefined;
        },
      });
    } catch {
      throw new Error(`${file.name}: this ZIP file cannot be read.`);
    }
    if (tooLarge instanceof Error) throw tooLarge;
    for (const [path, data] of Object.entries(entries))
      add(new File([new Uint8Array(data)], path.split(/[\\/]/).pop() ?? path));
  }
  return { files, skipped };
}

/** Redacts one opened file and checks the result, whatever its format. */
export async function redactOpened(
  opened: Opened,
  segments: readonly MaskSegment[],
  keepUntouchedPages: boolean,
): Promise<RedactionResult> {
  const { edits, values } = editsFromSegments(segments);
  if (opened.kind === "document")
    return opened.document.redact(edits, values, { keepUntouchedPages });
  const output = segments.map((s) => s.output).join("");
  const leaks = new Set(values.filter((v) => containsWord(output, v))).size;
  return {
    bytes: strToU8(output),
    mime: "text/plain;charset=utf-8",
    filename: opened.name.replace(/\.(txt|md)$/i, ".redacted.$1"),
    notices: [],
    verification:
      leaks === 0
        ? { ok: true, message: "Verified: no masked value appears in the output text." }
        : {
            ok: false,
            message: `${String(leaks)} masked value(s) still appear in the output. Do not share it.`,
          },
  };
}

export const openedText = (o: Opened): string => (o.kind === "text" ? o.text : o.document.text);
export const openedDocument = (o: Opened): LoadedDocument | undefined =>
  o.kind === "document" ? o.document : undefined;

const words = (s: string): string[] =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !/^(?:del|las|los|the|and|von|der|den|des)$/.test(w));

/**
 * The name of the output file. File names carry personal data as well ("nomina maria sanchez.pdf"):
 * when the name shares a word with a masked value, or a rule finds something in it, it is replaced.
 */
export function safeFilename(
  filename: string,
  masked: readonly string[],
  index: number,
  taken: Set<string>,
): string {
  const dot = filename.search(/(?:\.redacted)?\.[a-z0-9]+$/i);
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const extension = dot > 0 ? filename.slice(dot) : "";
  const hidden = new Set(masked.flatMap(words));
  const spaced = stem.replace(/[_-]+/g, " ");
  const personal =
    words(stem).some((w) => hidden.has(w)) ||
    [...findRuleSpans(stem), ...findRuleSpans(spaced)].some((s) => s.type !== "DATE");
  const base = personal ? `document-${String(index).padStart(3, "0")}` : stem;
  let name = `${base}${extension}`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}-${String(n)}${extension}`;
  taken.add(name.toLowerCase());
  return name;
}

export interface BatchOutput {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export function buildZip(files: readonly BatchOutput[]): Uint8Array<ArrayBuffer> {
  const tree: Zippable = {};
  // Documents are compressed already; the text files are small. The date is fixed on purpose.
  for (const f of files) tree[f.name] = [f.bytes, { level: 0, mtime: new Date(1980, 0, 2) }];
  return zipSync(tree);
}

export async function sha256(bytes: Uint8Array<ArrayBuffer> | ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
