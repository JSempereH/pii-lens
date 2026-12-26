import { useCallback, useRef, useState } from "react";
import type { MaskSegment } from "../core/mask/operators";
import { editsFromSegments, type LoadedDocument, type RedactionResult } from "../core/documents";
import { sha256 } from "../core/batch";
import { openFile } from "../core/open-file";

interface Callbacks {
  /** A plain text file was opened: its text goes into the editor. */
  readonly onText: (text: string) => void;
  /** Something new was opened: decisions made about the previous content no longer apply. */
  readonly onOpened: () => void;
}

/**
 * Everything about an opened file: reading it (with OCR progress and cancel), the redaction
 * result and its errors. A result belongs to the decisions it was made with, so it is only
 * shown while `resultKey` matches the one it was produced for.
 */
export function useDocumentSession({ onText, onOpened }: Callbacks) {
  const [doc, setDoc] = useState<LoadedDocument | null>(null);
  /** The file `doc` was read from, for its hash in the certificate. */
  const source = useRef<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keepPages, setKeepPages] = useState(false);
  const [stored, setStored] = useState<{ key: string; result: RedactionResult } | null>(null);
  const reading = useRef<AbortController | null>(null);
  // Each open gets a number. Only the latest may change the state: a file dropped while another
  // is still being read replaces it, and the older one, when it finishes, is ignored.
  const generation = useRef(0);

  const close = useCallback((): void => {
    setDoc(null);
    setStored(null);
    setError(null);
  }, []);

  const cancel = useCallback((): void => {
    reading.current?.abort();
  }, []);

  const open = useCallback(
    async (file: File | undefined): Promise<void> => {
      if (!file) return;
      reading.current?.abort();
      const gen = ++generation.current;
      const current = (): boolean => gen === generation.current;
      setError(null);
      setStored(null);
      setBusy(true);
      const controller = new AbortController();
      reading.current = controller;
      try {
        const opened = await openFile(file, {
          onProgress: (message) => {
            if (current()) setNote(message);
          },
          signal: controller.signal,
        });
        if (!current()) return;
        onOpened();
        if (opened.kind === "text") {
          setDoc(null);
          onText(opened.text);
        } else {
          source.current = file;
          setDoc(opened.document);
        }
      } catch (err: unknown) {
        if (current()) setError(err instanceof Error ? err.message : "Could not open the file.");
      } finally {
        if (current()) {
          setBusy(false);
          setNote(null);
          reading.current = null;
        }
      }
    },
    [onText, onOpened],
  );

  const exportDocument = useCallback(
    async (segments: readonly MaskSegment[], key: string): Promise<void> => {
      if (!doc) return;
      setBusy(true);
      setError(null);
      const { edits, values } = editsFromSegments(segments);
      try {
        const result = await doc.redact(edits, values, { keepUntouchedPages: keepPages });
        setStored({ key, result });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Redaction failed.");
      } finally {
        setBusy(false);
      }
    },
    [doc, keepPages],
  );

  /** SHA-256 of the open file. Computed when asked for, since few exports need it. */
  const sourceHash = useCallback(
    async (): Promise<string> => (source.current ? sha256(await source.current.arrayBuffer()) : ""),
    [],
  );

  const resultFor = (key: string): RedactionResult | null =>
    stored?.key === key ? stored.result : null;

  return {
    doc,
    busy,
    note,
    error,
    keepPages,
    setKeepPages,
    open,
    close,
    cancel,
    exportDocument,
    resultFor,
    sourceHash,
  };
}
