import { useCallback, useEffect, useState } from "react";
import type { AllowEntry } from "../core/allowlist";
import { expandFiles, openedDocument, openedText, sha256 } from "../core/batch";
import { buildCandidates, type Candidate } from "../core/candidates";
import type { Detector } from "../core/detector";
import { openFile, type Opened } from "../core/open-file";
import { analyseText, rulesForDocument } from "../core/pipeline";
import { applyLeave } from "../core/profiles";
import { applyReview } from "../core/review";
import type { EntityType, Span } from "../core/types";

/** The detectors and lists of an analysis. A new object means every document is analysed again. */
export interface BatchWork {
  readonly detectors: readonly Detector[];
  readonly allow: readonly AllowEntry[];
}

interface Decisions {
  readonly ignored: ReadonlySet<string>;
  readonly confirmed: ReadonlySet<string>;
}

export interface BatchItem extends Decisions {
  readonly id: number;
  readonly file: File;
  readonly opened?: Opened;
  readonly sourceSha256?: string;
  readonly spans?: readonly Span[];
  /** The analysis `spans` came from. */
  readonly work?: BatchWork;
  error?: string;
  readonly undo: readonly Decisions[];
  /** A person said the document can go out although not every value was reviewed. */
  readonly accepted: boolean;
}

export interface BatchView {
  readonly item: BatchItem;
  readonly text: string;
  readonly spans: readonly Span[];
  readonly candidates: readonly Candidate[];
  /** Values nobody has decided on. */
  readonly pending: number;
  /** Ready to export: analysed, and reviewed or accepted. A document without findings is never reviewed by itself. */
  readonly ready: boolean;
}

const cache = new WeakMap<BatchItem, { leave: ReadonlySet<EntityType>; view: BatchView }>();

/** What the item looks like with its decisions. Remembered per item, since a batch can hold a hundred. */
export function viewOf(
  item: BatchItem,
  leave: ReadonlySet<EntityType>,
  work: BatchWork,
): BatchView {
  const known = cache.get(item);
  let view = known?.leave === leave ? known.view : undefined;
  if (!view) {
    const text = item.opened ? openedText(item.opened) : "";
    const spans = applyReview(
      text,
      applyLeave(text, item.spans ?? [], leave, item.confirmed),
      item.ignored,
    );
    const layout = item.opened ? openedDocument(item.opened)?.pdf : undefined;
    const candidates = buildCandidates(text, spans, item.confirmed, layout);
    const pending = candidates.filter((c) => c.status === "pending").length;
    const reviewed = candidates.length > 0 && pending === 0;
    view = { item, text, spans, candidates, pending, ready: item.accepted || reviewed };
    cache.set(item, { leave, view });
  }
  // Findings of an older analysis are shown while the new one runs, but cannot be exported.
  return view.ready && item.work !== work ? { ...view, ready: false } : view;
}

let nextId = 1;

/** The queue of the desktop app's batches: opens and analyses one document at a time. */
export function useBatch(work: BatchWork, paused: boolean) {
  const [items, setItems] = useState<readonly BatchItem[]>([]);
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const change = useCallback((id: number, edit: (item: BatchItem) => BatchItem): void => {
    setItems((prev) => prev.map((i) => (i.id === id ? edit(i) : i)));
  }, []);

  const next = paused ? undefined : items.find((i) => i.error === undefined && i.work !== work);
  const id = next?.id;
  const file = next?.file;
  const opened = next?.opened;
  useEffect(() => {
    if (id === undefined || !file) return;
    const life = new AbortController();
    const { signal } = life;
    const step = async (): Promise<void> => {
      if (!opened) {
        const read = await openFile(file, {
          signal,
          onProgress: (m) => {
            if (!signal.aborted) setNote(m);
          },
        });
        const sourceSha256 = await sha256(await file.arrayBuffer());
        // Kept first and analysed in the next turn, so a change of settings does not read it again.
        if (!signal.aborted) change(id, (i) => ({ ...i, opened: read, sourceSha256 }));
        return;
      }
      const doc = openedDocument(opened);
      const detectors = [...rulesForDocument(doc?.kind, doc?.ocr === true), ...work.detectors];
      const spans = await analyseText(openedText(opened), detectors, work.allow, signal);
      // What was accepted was another analysis.
      change(id, (i) => ({ ...i, spans, work, accepted: false }));
    };
    step()
      .catch((e: unknown) => {
        if (signal.aborted) return;
        const message = e instanceof Error ? e.message : String(e);
        change(id, (i) => ({ ...i, error: message }));
      })
      .finally(() => {
        if (!signal.aborted) setNote(null);
      });
    return () => {
      life.abort();
    };
  }, [id, file, opened, work, change]);

  const add = useCallback(
    async (chosen: readonly File[]): Promise<void> => {
      setError(null);
      try {
        const result = await expandFiles([...items.map((i) => i.file), ...chosen]);
        const fresh = result.files.slice(items.length);
        setSkipped(result.skipped);
        setItems((prev) => [
          ...prev,
          ...fresh.map((f) => ({
            id: nextId++,
            file: f,
            ignored: new Set<string>(),
            confirmed: new Set<string>(),
            undo: [],
            accepted: false,
          })),
        ]);
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [items],
  );

  const decide = useCallback(
    (itemId: number, chosen: readonly Candidate[], decision: "mask" | "leave"): void => {
      change(itemId, (i) => {
        const ignored = new Set(i.ignored);
        const confirmed = new Set(i.confirmed);
        for (const { key } of chosen) {
          (decision === "mask" ? confirmed : ignored).add(key);
          (decision === "mask" ? ignored : confirmed).delete(key);
        }
        const undo = [...i.undo.slice(-49), { ignored: i.ignored, confirmed: i.confirmed }];
        return { ...i, ignored, confirmed, undo };
      });
    },
    [change],
  );
  const undo = useCallback(
    (itemId: number): void => {
      change(itemId, (i) => ({ ...i, ...i.undo[i.undo.length - 1], undo: i.undo.slice(0, -1) }));
    },
    [change],
  );
  const accept = useCallback((ids: readonly number[], accepted: boolean): void => {
    setItems((prev) => prev.map((i) => (ids.includes(i.id) ? { ...i, accepted } : i)));
  }, []);
  const retry = useCallback(
    (itemId: number): void => {
      change(itemId, (i) => {
        const rest = { ...i };
        delete rest.error;
        return rest;
      });
    },
    [change],
  );
  const remove = useCallback((itemId: number): void => {
    setItems((prev) => prev.filter((i) => i.id !== itemId));
  }, []);
  const clear = useCallback((): void => {
    setItems([]);
    setSkipped([]);
    setError(null);
  }, []);

  return {
    items,
    current: id,
    note,
    skipped,
    error,
    add,
    decide,
    undo,
    accept,
    retry,
    remove,
    clear,
  };
}
