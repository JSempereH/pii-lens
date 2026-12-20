/// <reference lib="webworker" />
import { env } from "@huggingface/transformers";
import ortMjsUrl from "onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs?url";
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm?url";
import { cachedBackend } from "./cached-backend";
import { JobQueue } from "./job-queue";
import { detectEntities, type NerBackend } from "./engine";
import type { WorkerRequest, WorkerResponse } from "./protocol";
import type { RecaseMode } from "./recase";
import { loadTransformersBackend } from "./transformers-backend";
import { IntegrityError, MODEL_CACHE_NAME, VerifiedModelCache } from "./verified-cache";

/**
 * Runs the NER model off the main thread. The text it receives is processed
 * here and results go back by postMessage; nothing else leaves the worker.
 * Model files are the only thing it downloads (see docs/decisions/0002).
 */
const scope = self as unknown as DedicatedWorkerGlobalScope;

function post(message: WorkerResponse): void {
  scope.postMessage(message);
}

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
// Multi-threading needs SharedArrayBuffer, which needs cross-origin isolation
// headers that static hosting cannot set. One thread is the honest default.
wasm.numThreads = 1;
wasm.proxy = false;

let backend: (NerBackend & { clear(): void }) | null = null;
// ONNX Runtime web sessions run one inference at a time; stale requests are skipped.
const jobs = new JobQueue();

async function load(): Promise<void> {
  const store = new VerifiedModelCache(await caches.open(MODEL_CACHE_NAME));
  env.useCustomCache = true;
  env.customCache = store;
  try {
    const loaded = await loadTransformersBackend({
      device: "wasm",
      onProgress: (p) => {
        post({ kind: "progress", loaded: p.loaded, total: p.total });
      },
    });
    // A refused file never reaches the cache, and the load must not succeed.
    if (store.failure) throw store.failure;
    // Sequences already analysed are not run again (an edit at the end of a text, a new custom term).
    backend = cachedBackend(loaded);
    post({ kind: "ready" });
  } catch (err) {
    const failure = store.failure ?? (err instanceof Error ? err : new Error(String(err)));
    post({
      kind: "load-error",
      message: failure.message,
      integrity: failure instanceof IntegrityError,
    });
  }
}

async function detect(
  id: number,
  text: string,
  signal: AbortSignal,
  thresholds?: Readonly<Record<string, number>>,
  recase?: RecaseMode,
): Promise<void> {
  try {
    if (!backend) throw new Error("Model is not loaded");
    const spans = await detectEntities(text, backend, {
      signal,
      ...(thresholds ? { threshold: thresholds } : {}),
      ...(recase ? { recase } : {}),
    });
    post({ kind: "result", id, spans });
  } catch (err) {
    post({ kind: "detect-error", id, message: err instanceof Error ? err.message : String(err) });
  }
}

scope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  switch (msg.kind) {
    case "load":
      void load();
      break;
    case "detect":
      jobs.add(msg.id, (signal) => detect(msg.id, msg.text, signal, msg.thresholds, msg.recase));
      break;
    case "cancel":
      jobs.cancel(msg.id);
      break;
  }
};
