import { EXTENDED_LABELS, EXTENDED_THRESHOLD, toSpans, WEB_EXTENDED_MODEL } from "./extended";
import { predictEntities, type PieceResult } from "./gliner";
import { serve } from "./serve";
import { loadGlinerBackend } from "./transformers-backend";

/** The worker of the larger model in the browser. Slow: it reports how far it is after each piece. */
serve({
  model: WEB_EXTENDED_MODEL,
  // Half the processors, so the page and the rest of the computer stay responsive.
  threads: Math.min(4, Math.max(1, Math.floor(navigator.hardwareConcurrency / 2))),
  load: async (onProgress) => {
    const backend = await loadGlinerBackend(onProgress);
    const cache = new Map<string, PieceResult>();
    return async ({ text }, signal, onPiece) => {
      const started = performance.now();
      const entities = await predictEntities(
        text,
        Object.keys(EXTENDED_LABELS),
        EXTENDED_THRESHOLD,
        backend,
        {
          signal,
          cache,
          onPiece: (done, total) => {
            const each = (performance.now() - started) / 1000 / done;
            onPiece(
              // Pieces that were remembered take no time and would make a wrong estimate.
              done > 0 && each > 0.2
                ? { done, total, secondsLeft: Math.ceil(each * (total - done)) }
                : { done, total },
            );
          },
        },
      );
      return toSpans(text, entities);
    };
  },
});
