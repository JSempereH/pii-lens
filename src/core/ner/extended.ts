import type { DetectOptions, Detector } from "../detector";
import type { EntityType, Span } from "../types";
import { endBeforeFormLabel } from "./form-labels";

/**
 * Extended detection: the GLiNER model of the desktop app (urchade/gliner_multi_pii-v1, ONNX with
 * 8-bit weights), run natively by desktop/app, or in the browser as a slow option (`WEB_EXTENDED_MODEL`).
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

/**
 * The same model for the browser: another 8-bit build of it, by a third party, because ours is not
 * published anywhere a page can fetch it from. It gives the same entities as the original on the
 * parity texts (docs/decisions/0018-larger-model-in-the-browser.md).
 */
export const WEB_EXTENDED_MODEL = {
  repo: "blinzl/gliner_multi_pii-v1-q8w",
  revision: "5698ced67406d94ab35c047bac2b81676b1a01c3",
  cacheName: "pii-lens-extended-v1",
  weights: "model_q8w",
  files: {
    "config.json": "8aece71b73ca0fbd6dd121ad755deb736e7757d053ced523c2e4959ff446d3f5",
    "tokenizer.json": "914bd3c8fb7b525af9e23b60d0ec7b1248ddb2b99014efd9c02ebeb022f8cab7",
    "tokenizer_config.json": "78f866883daf7ee2bc400200a155cdbe9116ed0a6ed597ff573ea2c9862a89a6",
    "onnx/model_q8w.onnx": "44f585d75056da592e5d1f56219653aea3afa05da1d54805d79f53551e062072",
    "onnx/model_q8w.onnx_data": "4efe2f617e9694e83ada50ebb027b59f55394323de8315987a924176fb3fe1aa",
  },
  totalBytes: 411_442_928,
  license: "Apache-2.0",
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
    const end = endBeforeFormLabel(text, e.start, e.end);
    if (end === e.start) continue;
    out.push({
      start: e.start,
      end,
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
