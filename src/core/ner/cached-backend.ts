import type { NerBackend } from "./engine";

/**
 * Wraps a backend so that a sequence of word pieces the model has already seen is not run again.
 * The model is by far the slowest part of the app (single-threaded WASM, seconds for a page), and
 * the same sequences come back all the time: the windows of the unchanged start of a text while
 * typing at the end, the whole text when only a threshold, a custom term or the allowlist
 * changed. The answer for a given sequence never depends on anything else, so the output is
 * exactly the one an uncached run gives.
 */
export function cachedBackend(
  backend: NerBackend,
  maxEntries = 256,
): NerBackend & { clear(): void } {
  const seen = new Map<string, ArrayLike<number>>();
  return {
    ...backend,
    async infer(ids) {
      const key = ids.join(",");
      const hit = seen.get(key);
      if (hit) {
        // Re-insert: a Map iterates in insertion order, so this makes the entry the newest.
        seen.delete(key);
        seen.set(key, hit);
        return hit;
      }
      const logits = Float32Array.from(await backend.infer(ids));
      seen.set(key, logits);
      if (seen.size > maxEntries) {
        const oldest = seen.keys().next();
        if (!oldest.done) seen.delete(oldest.value);
      }
      return logits;
    },
    clear: () => {
      seen.clear();
    },
  };
}
