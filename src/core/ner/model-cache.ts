import { NER_MODEL } from "./model";
import { hasAllFiles, MODEL_CACHE_NAME } from "./verified-cache";

export type StoredModel = "stored" | "absent" | "unsupported";

/**
 * Reports whether the model files are already in this browser, so the UI can
 * say "no download needed". Uses the Cache API, which needs a secure context.
 */
export async function storedModelState(): Promise<StoredModel> {
  if (typeof caches === "undefined") return "unsupported";
  try {
    if (!(await caches.has(MODEL_CACHE_NAME))) return "absent";
    const cache = await caches.open(MODEL_CACHE_NAME);
    return (await hasAllFiles(cache)) ? "stored" : "absent";
  } catch {
    return "unsupported";
  }
}

/** Deletes the downloaded model from this browser. Returns true if something was removed. */
export async function deleteStoredModel(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  return caches.delete(MODEL_CACHE_NAME);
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

export const MODEL_DOWNLOAD_MB = Math.round(NER_MODEL.totalBytes / 1_000_000);
