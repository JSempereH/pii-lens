import type { Span } from "../types";
import type { RecaseMode } from "./recase";

/** Messages between the main thread and the NER worker. */
export type WorkerRequest =
  | { readonly kind: "load" }
  | {
      readonly kind: "detect";
      readonly id: number;
      readonly text: string;
      /** Decision threshold per model label. Omitted means the default. */
      readonly thresholds?: Readonly<Record<string, number>>;
      /** How lowercase and uppercase text is read. Omitted means "auto". */
      readonly recase?: RecaseMode;
    }
  | { readonly kind: "cancel"; readonly id: number };

export type WorkerResponse =
  | { readonly kind: "progress"; readonly loaded: number; readonly total: number }
  | { readonly kind: "ready" }
  | { readonly kind: "load-error"; readonly message: string; readonly integrity: boolean }
  /** Progress of an analysis that runs in pieces. `secondsLeft` is an estimate, once there is one. */
  | {
      readonly kind: "piece";
      readonly id: number;
      readonly done: number;
      readonly total: number;
      readonly secondsLeft?: number;
    }
  | { readonly kind: "result"; readonly id: number; readonly spans: readonly Span[] }
  | { readonly kind: "detect-error"; readonly id: number; readonly message: string };
