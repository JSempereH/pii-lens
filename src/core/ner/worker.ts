import { cachedBackend } from "./cached-backend";
import { detectEntities } from "./engine";
import { NER_MODEL } from "./model";
import { serve } from "./serve";
import { loadTransformersBackend } from "./transformers-backend";

/** The worker of the small model (DistilBERT). */
serve({
  model: NER_MODEL,
  threads: 1,
  load: async (onProgress) => {
    // Sequences already analysed are not run again (an edit at the end of a text, a new custom term).
    const backend = cachedBackend(await loadTransformersBackend({ device: "wasm", onProgress }));
    return ({ text, thresholds, recase }, signal) =>
      detectEntities(text, backend, {
        signal,
        ...(thresholds ? { threshold: thresholds } : {}),
        ...(recase ? { recase } : {}),
      });
  },
});
