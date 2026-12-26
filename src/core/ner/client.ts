import type { DetectOptions, Detector } from "../detector";
import type { Span } from "../types";
import { NER_DETECTOR_VERSION } from "./model";
import { PROFILES, RECASE_FOR, type Sensitivity } from "./profiles";
import type { RecaseMode } from "./recase";
import type { WorkerRequest, WorkerResponse } from "./protocol";

/** How far a slow analysis is. */
export interface PieceProgress {
  readonly done: number;
  readonly total: number;
  readonly secondsLeft?: number;
}

export type NerStatus =
  | { readonly state: "off" }
  | { readonly state: "loading"; readonly loaded: number; readonly total: number }
  | { readonly state: "ready"; readonly piece?: PieceProgress }
  | { readonly state: "error"; readonly message: string; readonly integrity: boolean };

/** The part of a Worker that the client uses. Lets tests inject a fake. */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

interface Pending {
  readonly resolve: (spans: readonly Span[]) => void;
  readonly reject: (error: Error) => void;
}

/**
 * Main-thread handle to the NER worker. It owns the worker lifecycle (nothing
 * is downloaded or started until `enable()`), exposes status for the UI, and
 * provides the `Detector` that the detection hook uses once the model is ready.
 */
export class NerClient {
  private worker: WorkerLike | null = null;
  private status: NerStatus = { state: "off" };
  private readonly listeners = new Set<() => void>();
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  // Declared before `detector`: field initializers run in order and detectorFor uses it.
  private readonly detectors = new Map<Sensitivity, Detector>();

  /** The default (balanced) detector. Stable across the client's lifetime. */
  readonly detector: Detector = this.detectorFor("balanced");

  /**
   * A detector bound to a sensitivity profile. Each profile has one stable
   * object, so React sees a new detector (and re-runs analysis) only when the
   * profile actually changes.
   */
  detectorFor(sensitivity: Sensitivity): Detector {
    let d = this.detectors.get(sensitivity);
    if (!d) {
      d = {
        id: "ner",
        kind: "model",
        version: `${NER_DETECTOR_VERSION}/${sensitivity}`,
        detect: (text, options) =>
          this.detect(text, options, PROFILES[sensitivity].thresholds, RECASE_FOR[sensitivity]),
      };
      this.detectors.set(sensitivity, d);
    }
    return d;
  }

  constructor(private readonly createWorker: () => WorkerLike) {}

  getStatus = (): NerStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Starts the worker and downloads the model if it is not cached. Idempotent. */
  enable(): void {
    if (this.worker || this.status.state === "ready") return;
    const worker = this.createWorker();
    this.worker = worker;
    this.setStatus({ state: "loading", loaded: 0, total: 0 });
    worker.onmessage = (event) => {
      this.handle(event.data);
    };
    worker.onerror = (event) => {
      this.fail(event.message || "The model worker crashed", false);
    };
    worker.postMessage({ kind: "load" });
  }

  /** Stops the worker and frees its memory. The cached model files are kept. */
  disable(): void {
    this.stopWorker(new Error("Name detection was turned off"));
    this.setStatus({ state: "off" });
  }

  private detect(
    text: string,
    options: DetectOptions = {},
    thresholds?: Readonly<Record<string, number>>,
    recase?: RecaseMode,
  ): Promise<readonly Span[]> {
    const worker = this.worker;
    if (this.status.state !== "ready" || !worker) {
      return Promise.reject(new Error("The model is not ready"));
    }
    const signal = options.signal;
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
    const id = this.nextId++;
    return new Promise<readonly Span[]>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      signal?.addEventListener(
        "abort",
        () => {
          if (this.settle(id)) {
            worker.postMessage({ kind: "cancel", id });
            reject(new DOMException("Aborted", "AbortError"));
          }
        },
        { once: true },
      );
      worker.postMessage({
        kind: "detect",
        id,
        text,
        ...(thresholds ? { thresholds } : {}),
        ...(recase ? { recase } : {}),
      });
    });
  }

  private handle(message: WorkerResponse): void {
    switch (message.kind) {
      case "progress":
        if (this.status.state === "loading") {
          this.setStatus({ state: "loading", loaded: message.loaded, total: message.total });
        }
        break;
      case "ready":
        this.setStatus({ state: "ready" });
        break;
      case "load-error":
        this.fail(message.message, message.integrity);
        break;
      case "piece":
        // Pieces of an analysis that was cancelled meanwhile say nothing about the current one.
        if (this.pending.has(message.id) && this.status.state === "ready") {
          const { done, total, secondsLeft } = message;
          this.setStatus({
            state: "ready",
            piece: { done, total, ...(secondsLeft === undefined ? {} : { secondsLeft }) },
          });
        }
        break;
      case "result": {
        const p = this.settle(message.id);
        p?.resolve(message.spans);
        break;
      }
      case "detect-error": {
        const p = this.settle(message.id);
        p?.reject(new Error(message.message));
        break;
      }
    }
  }

  private settle(id: number): Pending | undefined {
    const p = this.pending.get(id);
    this.pending.delete(id);
    if (this.pending.size === 0 && this.status.state === "ready" && this.status.piece)
      this.setStatus({ state: "ready" });
    return p;
  }

  private fail(message: string, integrity: boolean): void {
    this.stopWorker(new Error(message));
    this.setStatus({ state: "error", message, integrity });
  }

  private stopWorker(reason: Error): void {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
  }

  private setStatus(status: NerStatus): void {
    this.status = status;
    for (const l of this.listeners) l();
  }
}
