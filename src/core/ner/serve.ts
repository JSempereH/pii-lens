/// <reference lib="webworker" />
import { env } from "@huggingface/transformers";
import ortMjsUrl from "onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs?url";
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url";
import type { Span } from "../types";
import { JobQueue } from "./job-queue";
import type { PinnedModel } from "./model";
import type { WorkerRequest, WorkerResponse } from "./protocol";
import type { LoadProgress } from "./transformers-backend";
import { IntegrityError, VerifiedModelCache } from "./verified-cache";

type DetectRequest = Extract<WorkerRequest, { kind: "detect" }>;
type PieceMessage = Extract<WorkerResponse, { kind: "piece" }>;

export interface Served {
  readonly model: PinnedModel;
  /** Threads to use where the page may use more than one. */
  readonly threads: number;
  /** Loads the model and returns the function that analyses a text. */
  readonly load: (onProgress: (p: LoadProgress) => void) => Promise<Analyse>;
}
export type Analyse = (
  request: DetectRequest,
  signal: AbortSignal,
  onPiece: (p: Omit<PieceMessage, "kind" | "id">) => void,
) => Promise<readonly Span[]>;

/**
 * Runs a model off the main thread. The text it receives is processed here and results go back by
 * postMessage; nothing else leaves the worker. Model files are the only thing it downloads (see
 * docs/decisions/0002). Each worker entry calls this once with its model.
 */
export function serve({ model, threads, load }: Served): void {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  const post = (message: WorkerResponse): void => {
    scope.postMessage(message);
  };

  // Self-hosted runtime. No CDN: the CSP only allows our origin and the model host.
  env.allowLocalModels = false;
  env.useBrowserCache = false;
  // A blob: URL for the runtime loader would be blocked by our CSP, and we do not
  // want to allow blob: scripts. The loader is imported directly from our origin.
  env.useWasmCache = false;
  const wasm = env.backends.onnx.wasm;
  if (!wasm) throw new Error("ONNX wasm backend is unavailable");
  wasm.wasmPaths = {
    mjs: new URL(ortMjsUrl, scope.location.href).href,
    wasm: new URL(ortWasmUrl, scope.location.href).href,
  };
  // More than one thread needs SharedArrayBuffer, which needs headers (config/csp.ts) that some
  // hosts, GitHub Pages among them, cannot send.
  wasm.numThreads = scope.crossOriginIsolated ? threads : 1;
  wasm.proxy = false;

  let analyse: Analyse | null = null;
  // ONNX Runtime web sessions run one inference at a time; stale requests are skipped.
  const jobs = new JobQueue();

  const start = async (): Promise<void> => {
    const store = new VerifiedModelCache(await caches.open(model.cacheName), model);
    env.useCustomCache = true;
    env.customCache = store;
    try {
      const loaded = await load((p) => {
        post({ kind: "progress", loaded: p.loaded, total: p.total });
      });
      // A refused file never reaches the cache, and the load must not succeed.
      if (store.failure) throw store.failure;
      analyse = loaded;
      post({ kind: "ready" });
    } catch (err) {
      const failure = store.failure ?? (err instanceof Error ? err : new Error(String(err)));
      post({
        kind: "load-error",
        message: failure.message,
        integrity: failure instanceof IntegrityError,
      });
    }
  };

  const detect = async (request: DetectRequest, signal: AbortSignal): Promise<void> => {
    const { id } = request;
    try {
      if (!analyse) throw new Error("Model is not loaded");
      const spans = await analyse(request, signal, (p) => {
        post({ kind: "piece", id, ...p });
      });
      post({ kind: "result", id, spans });
    } catch (err) {
      post({ kind: "detect-error", id, message: err instanceof Error ? err.message : String(err) });
    }
  };

  scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
    const msg = event.data;
    switch (msg.kind) {
      case "load":
        void start();
        break;
      case "detect":
        jobs.add(msg.id, (signal) => detect(msg, signal));
        break;
      case "cancel":
        jobs.cancel(msg.id);
        break;
    }
  };
}
