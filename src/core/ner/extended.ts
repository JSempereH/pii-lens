import type { DetectOptions, Detector } from "../detector";
import type { EntityType, Span } from "../types";

/**
 * Extended detection: the GLiNER model of the desktop app (urchade/gliner_multi_pii-v1, ONNX with
 * 8-bit weights), run natively by desktop/app. The browser build never has it.
 *
 * The labels, the threshold and the way its spans join the others are the ones measured in
 * eval/comparison/README.md ("Larger models for a desktop app"): the model is asked for these
 * descriptions, each mapped to one of our types, at its model card's threshold of 0.5. Its spans
 * are a model layer, merged with the rules and DistilBERT by the usual policy (ADR 0004).
 */
export const EXTENDED_LABELS: Readonly<Record<string, EntityType>> = {
  person: "PERSON",
  email: "EMAIL",
  "phone number": "PHONE",
  address: "ADDRESS",
  city: "ADDRESS",
  "postal code": "ADDRESS",
  organization: "ORG",
  date: "DATE",
  "date of birth": "DATE",
  "national id number": "ID_NUMBER",
  "social security number": "ID_NUMBER",
  "tax identification number": "ID_NUMBER",
  "passport number": "ID_NUMBER",
  "driver's license number": "ID_NUMBER",
  iban: "IBAN",
  "bank account number": "IBAN",
  "credit card number": "CREDIT_CARD",
  "ip address": "IP",
  url: "URL",
};

export const EXTENDED_THRESHOLD = 0.5;

export const EXTENDED_MODEL = {
  name: "urchade/gliner_multi_pii-v1",
  revision: "1fcf13e85f4eef5394e1fcd406cf2ca9ea82351d",
  license: "Apache-2.0",
  format: "ONNX, int8 embeddings and 8-bit weights",
  sizeMb: 366,
} as const;

/** What the native side returns: UTF-16 offsets into the text it was given. */
export interface ExtendedEntity {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly score: number;
}

export type ExtendedState =
  | { readonly state: "unavailable" }
  | { readonly state: "loading" }
  | { readonly state: "ready" }
  | { readonly state: "missing"; readonly dir: string }
  | { readonly state: "failed"; readonly message: string };

/** Calls the native side. Injected so that tests need no desktop. */
export type ExtendedInvoke = (
  text: string,
  labels: readonly string[],
  threshold: number,
) => Promise<readonly ExtendedEntity[]>;

/** Entities as spans of this project, dropping any label or range that is not ours. */
export function toSpans(text: string, entities: readonly ExtendedEntity[]): Span[] {
  const out: Span[] = [];
  for (const e of entities) {
    const type = EXTENDED_LABELS[e.label];
    if (type === undefined) continue;
    if (!(e.start >= 0 && e.end > e.start && e.end <= text.length)) continue;
    out.push({
      start: e.start,
      end: e.end,
      type,
      detector: "model",
      score: Math.min(1, Math.max(0, e.score)),
      status: "pending",
    });
  }
  return out;
}

export class ExtendedDetector implements Detector {
  readonly id = "model.extended";
  readonly kind = "model" as const;
  readonly version = `gliner_multi_pii-v1@${EXTENDED_MODEL.revision.slice(0, 7)}+onnx-w8`;

  constructor(private readonly call: ExtendedInvoke) {}

  async detect(text: string, options?: DetectOptions): Promise<readonly Span[]> {
    if (text.trim() === "") return [];
    const entities = await this.call(text, Object.keys(EXTENDED_LABELS), EXTENDED_THRESHOLD);
    options?.signal?.throwIfAborted();
    return toSpans(text, entities);
  }
}
