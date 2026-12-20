import type { DetectorKind, Span } from "./types";

export interface DetectOptions {
  readonly signal?: AbortSignal;
}

/**
 * A detection layer. Implementations must be pure with respect to the input text
 * and must never send it anywhere (see docs/decisions/0002-network-policy.md).
 *
 * The method is async so that model-backed detectors (running in a Web Worker)
 * and synchronous rule-based detectors share one interface.
 */
export interface Detector {
  readonly id: string;
  readonly kind: DetectorKind;
  /** Recorded in audit reports. */
  readonly version: string;
  detect(text: string, options?: DetectOptions): Promise<readonly Span[]>;
}
