import type {
  createWorker as tesseractCreateWorker,
  Worker as TesseractWorker,
} from "tesseract.js";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import coreUrl from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url";
import { ocrWorkers } from "./concurrency";
import type { OcrEngine, OcrLanguage, OcrPage, OcrWord } from "./types";

/**
 * The browser OCR engine: tesseract.js, with everything it needs served from this origin so the
 * CSP and the "no request leaves the page" tests keep holding. The worker script and the
 * WebAssembly core come from the bundle, the language data from `ocr/lang/` (downloaded and
 * hash-checked at build time by scripts/fetch-ocr-data.mjs). Nothing is fetched from a CDN and
 * no worker is started from a `blob:` URL.
 *
 * This is the only file that imports tesseract.js (src/__tests__/model-containment.test.ts).
 */
type CreateWorker = typeof tesseractCreateWorker;

const here = (relative: string): string => new URL(relative, document.baseURI).href;

/**
 * Measured on synthetic scans (eval/ocr/README.md): adaptive thresholding took dark and
 * low-contrast pages from 83% to 91% of entities covered, for 9% more time.
 */
const PARAMETERS = {
  tessedit_pageseg_mode: "3",
  preserve_interword_spaces: "0",
  thresholding_method: "2",
} as const;

interface Slot {
  worker: TesseractWorker | null;
  loaded: string;
  busy: boolean;
}

/**
 * An engine with up to `maxWorkers` workers, started only when pages are read at the same time
 * (one image uses one). A page waits for a free worker.
 */
export function createBrowserOcrEngine(maxWorkers: number = ocrWorkers()): OcrEngine {
  const slots: Slot[] = [];
  const waiting: (() => void)[] = [];

  async function acquire(): Promise<Slot> {
    for (;;) {
      const free = slots.find((s) => !s.busy);
      if (free) {
        free.busy = true;
        return free;
      }
      if (slots.length < maxWorkers) {
        const slot: Slot = { worker: null, loaded: "", busy: true };
        slots.push(slot);
        return slot;
      }
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
  }

  function release(slot: Slot): void {
    slot.busy = false;
    waiting.shift()?.();
  }

  async function ensure(slot: Slot, languages: string): Promise<TesseractWorker> {
    if (slot.worker && slot.loaded === languages) return slot.worker;
    await slot.worker?.terminate();
    slot.worker = null;
    // tesseract.js is CommonJS: depending on the bundler its API is on the module or on `default`.
    const mod = (await import("tesseract.js")) as unknown as {
      createWorker?: CreateWorker;
      default?: { createWorker: CreateWorker };
    };
    const createWorker = mod.createWorker ?? mod.default?.createWorker;
    if (!createWorker) throw new Error("The OCR library could not be loaded.");
    const created = await createWorker(languages, 1, {
      workerPath: here(workerUrl),
      corePath: here(coreUrl),
      langPath: here("ocr/lang"),
      workerBlobURL: false,
      gzip: false,
      cacheMethod: "none",
    });
    // The parameter names are tesseract's own; the library types only the page segmentation enum.
    await created.setParameters(
      PARAMETERS as unknown as Parameters<TesseractWorker["setParameters"]>[0],
    );
    slot.worker = created;
    slot.loaded = languages;
    return created;
  }

  return {
    async recognize(image, languages: readonly OcrLanguage[], options): Promise<OcrPage> {
      const signal = options?.signal;
      signal?.throwIfAborted();
      const slot = await acquire();
      try {
        signal?.throwIfAborted();
        const active = await ensure(slot, languages.join("+"));
        const abort = new Promise<never>((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => {
              // tesseract.js cannot cancel a page in flight, so this worker is dropped.
              const dead = slot.worker;
              slot.worker = null;
              void dead?.terminate();
              reject(new DOMException("OCR aborted", "AbortError"));
            },
            { once: true },
          );
        });
        const { data } = await Promise.race([
          active.recognize(
            image as Parameters<TesseractWorker["recognize"]>[0],
            {},
            { blocks: true },
          ),
          abort,
        ]);
        const words: OcrWord[] = [];
        let line = 0;
        for (const block of data.blocks ?? [])
          for (const paragraph of block.paragraphs)
            for (const l of paragraph.lines) {
              for (const w of l.words) {
                words.push({
                  text: w.text,
                  box: [w.bbox.x0, w.bbox.y0, w.bbox.x1, w.bbox.y1],
                  confidence: w.confidence,
                  line,
                });
              }
              line++;
            }
        const size = image instanceof HTMLCanvasElement ? image : null;
        return { width: size?.width ?? 0, height: size?.height ?? 0, words };
      } finally {
        release(slot);
      }
    },
    async terminate() {
      const all = slots.splice(0);
      await Promise.all(
        all.map(async (s) => {
          await s.worker?.terminate();
        }),
      );
    },
  };
}

/** OCR reads all four languages at once: a page often mixes them, and the user need not say. */
export const OCR_LANGUAGES: readonly OcrLanguage[] = ["eng", "spa", "deu", "fra"];

/** Longest side, in pixels, sent to OCR. A phone photo is bigger and no more legible. */
export const MAX_OCR_SIDE = 4000;

let shared: OcrEngine | undefined;

/** One engine per page: loading the core and the language data is the slow part. */
export function getOcrEngine(): OcrEngine {
  shared ??= createBrowserOcrEngine();
  return shared;
}
