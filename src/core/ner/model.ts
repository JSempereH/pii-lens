import type { EntityType } from "../types";

/** A model fetched from Hugging Face: an exact commit and the SHA-256 of every file it needs. */
export interface PinnedModel {
  readonly repo: string;
  readonly revision: string;
  readonly files: Readonly<Record<string, string>>;
  readonly totalBytes: number;
  /** Name of the browser cache that holds it. */
  readonly cacheName: string;
}

/**
 * The NER model this build can load. Everything here is pinned so a run can
 * be reproduced and audited: an exact commit of the Hugging Face repository and
 * the SHA-256 of the weights file. See docs/decisions/0005-ner-model.md.
 */
export const NER_MODEL = {
  cacheName: "pii-lens-model-v1",
  repo: "Xenova/distilbert-base-multilingual-cased-ner-hrl",
  /** Immutable commit of the repository. */
  revision: "c2a4dbf593c57f47004c5bc2d3770d311aee9c43",
  /** transformers.js dtype that selects `onnx/model_quantized.onnx` (int8). */
  dtype: "q8",
  /**
   * Every file the loader requests, with its SHA-256. A file that is not listed
   * here, or whose hash differs, is refused and never cached.
   */
  files: {
    "config.json": "38847be4dc6699b1218a749ed69f888c2ccc7b4deba98e3c4a1cac8cb34d54c8",
    "tokenizer.json": "bf1b59b7b11c95f194f51708d918eea378e09d05f84c0e1656dc5180e8117088",
    "tokenizer_config.json": "2d61ce6c7646881e0e7ef08e3b5dd655a19553ab85c41b1a3c27090a63ff6f49",
    "onnx/model_quantized.onnx": "24a0b98f4dd4cd92842f5a541272f86f760225a64a29928eddef14bdb2edb986",
  },
  /** Total download size in bytes (sum of the files above). */
  totalBytes: 138_280_491,
  license: "AFL-3.0",
  baseModel: "Davlan/distilbert-base-multilingual-cased-ner-hrl",
  languages: ["ar", "de", "en", "es", "fr", "it", "lv", "nl", "pt", "zh"],
  /**
   * Window length in tokens, including [CLS] and [SEP]. The model accepts 512, but a text is read
   * in overlapping windows of 256 (overlap 32): same recall and precision within a point on four
   * data sets, and a window costs less, so less is recomputed after an edit (docs/performance.md).
   */
  maxSequence: 256,
} as const;

/** Version string recorded in audit reports. */
export const NER_DETECTOR_VERSION = `${NER_MODEL.repo}@${NER_MODEL.revision.slice(0, 7)}`;

/** Model label (without the B-/I- prefix) to our entity type. */
export const LABEL_TO_TYPE: Readonly<Record<string, EntityType>> = {
  PER: "PERSON",
  ORG: "ORG",
  // The model tags places (cities, countries, regions), not postal addresses.
  // They are shown as "Address / place" because they are location quasi-identifiers.
  LOC: "ADDRESS",
  DATE: "DATE",
};

/** Default decision threshold on P(entity) = 1 - P(outside). Calibrated in H6. */
export const DEFAULT_THRESHOLD = 0.5;
