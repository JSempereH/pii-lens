/**
 * Core domain types shared by every detection layer.
 * Offsets are UTF-16 code unit indices into the source text, end-exclusive.
 */

export const ENTITY_TYPES = [
  "PERSON",
  "EMAIL",
  "PHONE",
  "ADDRESS",
  "ORG",
  "DATE",
  "ID_NUMBER",
  "IBAN",
  "CREDIT_CARD",
  "IP",
  "URL",
  "CUSTOM",
] as const;

export type EntityType = (typeof ENTITY_TYPES)[number];

/** Detection layers. */
export type DetectorKind = "rules" | "model" | "user" | "manual";

export type SpanStatus = "pending" | "accepted" | "rejected" | "manual";

export interface Span {
  readonly start: number;
  readonly end: number;
  readonly type: EntityType;
  readonly detector: DetectorKind;
  /**
   * Confidence in [0, 1] that the span is an entity of `type`.
   * 1 means a checksum validated the value. Pattern-only hits are lower.
   */
  readonly score: number;
  readonly status: SpanStatus;
  /** Identifier of the rule that produced the span (rules layer only). */
  readonly ruleId?: string;
  /**
   * Set when the user moved or resized the box of a finding: what the detectors had found
   * before. The span itself is then a "manual" one, so it outranks every detector.
   */
  readonly adjustedFrom?: {
    readonly detector: DetectorKind;
    readonly ruleId?: string;
    readonly score: number;
  };
}
