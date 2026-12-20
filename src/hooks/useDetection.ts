import { useEffect, useRef, useState } from "react";
import type { Detector } from "../core/detector";
import { mergeSpans } from "../core/merge";
import { remapSpans } from "../core/remap";
import type { Span } from "../core/types";

export interface Analysis {
  /** The exact text the spans refer to. Offsets are only valid for this string. */
  readonly text: string;
  readonly spans: readonly Span[];
  /** False while some detector (for example the model) is still running on `text`. */
  readonly complete: boolean;
}

export interface DetectionState {
  readonly analysis: Analysis;
  /** True while the analysis lags behind the current input. */
  readonly pending: boolean;
  /** True when rules results are shown but a slower detector is still running. */
  readonly working: boolean;
  readonly error: string | null;
}

const EMPTY: Analysis = { text: "", spans: [], complete: true };
const DEBOUNCE_MS = 150;

function message(err: unknown): string {
  return err instanceof Error ? err.message : "Detection failed";
}

/**
 * Runs the detectors on a debounced copy of `text`. Spans are always returned
 * together with the text they were computed on, so a stale analysis can never
 * be rendered against newer text.
 *
 * Fast detectors show up first and slower ones (the model) are merged in as
 * they finish. A detector that fails does not discard the others' results.
 *
 * While a slow detector re-runs after an edit, its previous spans stay in the analysis, moved to
 * their new positions, so findings do not disappear with every keystroke. Spans the edit touched
 * are dropped until the fresh result arrives.
 *
 * `detectors` must be referentially stable (memoize it): a new array means a
 * new analysis, so passing a fresh literal on every render restarts the work.
 */
export function useDetection(text: string, detectors: readonly Detector[]): DetectionState {
  const [analysis, setAnalysis] = useState<Analysis>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  // The last finished result of each slow detector, with the text it was computed on.
  const lastSlow = useRef(new Map<string, { text: string; spans: readonly Span[] }>());

  useEffect(() => {
    if (text === "") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setAnalysis((prev) => (prev.text === text ? { ...prev, complete: false } : prev));
      const results = new Map<Detector, readonly Span[]>();
      let remaining = detectors.length;
      let failure: string | null = null;
      setError(null);

      const publish = (): void => {
        const spans: Span[] = [];
        for (const detector of detectors) {
          const done = results.get(detector);
          if (done) {
            spans.push(...done);
            continue;
          }
          const previous =
            detector.kind === "model" ? lastSlow.current.get(detector.id) : undefined;
          if (previous) spans.push(...remapSpans(previous.text, text, previous.spans));
        }
        setAnalysis({ text, spans: mergeSpans(spans), complete: remaining === 0 });
      };
      if (remaining === 0) publish();

      for (const detector of detectors) {
        detector
          .detect(text, { signal: controller.signal })
          .then((spans) => {
            if (controller.signal.aborted) return;
            results.set(detector, spans);
            if (detector.kind === "model") lastSlow.current.set(detector.id, { text, spans });
          })
          .catch((err: unknown) => {
            if (controller.signal.aborted) return;
            failure = `${detector.id}: ${message(err)}`;
            setError(failure);
          })
          .finally(() => {
            if (controller.signal.aborted) return;
            remaining--;
            publish();
          });
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, detectors]);

  const current = text === "" ? EMPTY : analysis;
  const lagging = current.text !== text;
  return { analysis: current, pending: lagging, working: !lagging && !current.complete, error };
}
