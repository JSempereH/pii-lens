import { NER_MODEL, type PinnedModel } from "./model";
import { hasAllFiles } from "./verified-cache";

export type StoredModel = "stored" | "absent" | "unsupported";

/**
 * Reports whether the model files are already in this browser, so the UI can
 * say "no download needed". Uses the Cache API, which needs a secure context.
 */
export async function storedModelState(model: PinnedModel = NER_MODEL): Promise<StoredModel> {
  if (typeof caches === "undefined") return "unsupported";
  try {
    if (!(await caches.has(model.cacheName))) return "absent";
    const cache = await caches.open(model.cacheName);
    return (await hasAllFiles(cache, model)) ? "stored" : "absent";
  } catch {
    return "unsupported";
  }
}

/** Deletes the downloaded model from this browser. Returns true if something was removed. */
export async function deleteStoredModel(model: PinnedModel = NER_MODEL): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  return caches.delete(model.cacheName);
}

/**
 * Asks the browser not to evict the model under storage pressure. Best effort:
 * browsers may ignore or silently deny it, and the model is simply re-downloaded then.
 */
export async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage.persist();
  } catch {
    // Not available or denied. Nothing to do.
  }
}

export const downloadMb = (model: PinnedModel): number => Math.round(model.totalBytes / 1_000_000);
export const MODEL_DOWNLOAD_MB = downloadMb(NER_MODEL);
