import {
  AutoModelForTokenClassification,
  AutoTokenizer,
  Tensor,
  type ProgressInfo,
} from "@huggingface/transformers";
import type { NerBackend } from "./engine";
import { NER_MODEL } from "./model";

/**
 * Connects the engine to transformers.js. This is the only module (besides the
 * worker that configures it) allowed to import the library: a test enforces it,
 * so model code cannot spread through the app unnoticed.
 */
export interface LoadProgress {
  /** Bytes received across all model files so far. */
  readonly loaded: number;
  readonly total: number;
}

export interface BackendOptions {
  readonly onProgress?: (progress: LoadProgress) => void;
  /** transformers.js execution device. "wasm" in browsers (default), "cpu" in Node tests. */
  readonly device?: "wasm" | "webgpu" | "cpu";
  /** Weights precision. Defaults to the pinned int8 build; other values are for the evaluation study only. */
  readonly dtype?: "q8" | "fp16" | "fp32";
}

export async function loadTransformersBackend(options: BackendOptions = {}): Promise<NerBackend> {
  const progress_callback = (info: ProgressInfo): void => {
    if (info.status === "progress_total") {
      options.onProgress?.({ loaded: info.loaded, total: info.total });
    }
  };
  const pinned = NER_MODEL;
  const common = { revision: pinned.revision, progress_callback } as const;

  const tokenizer = await AutoTokenizer.from_pretrained(pinned.repo, common);
  const model = await AutoModelForTokenClassification.from_pretrained(pinned.repo, {
    ...common,
    dtype: options.dtype ?? pinned.dtype,
    device: options.device ?? "wasm",
  });

  const config = model.config as unknown as { id2label?: Record<string, string> };
  const id2label = config.id2label;
  if (!id2label) throw new Error("Model config has no id2label");
  const labels = Object.keys(id2label)
    .map(Number)
    .sort((a, b) => a - b)
    .map((i) => id2label[String(i)] ?? "O");

  // BERT-family special tokens. Looked up by name and checked, not assumed.
  const clsId = tokenizer.convert_tokens_to_ids("[CLS]");
  const sepId = tokenizer.sep_token_id || tokenizer.convert_tokens_to_ids("[SEP]");
  if (typeof clsId !== "number" || typeof sepId !== "number") {
    throw new Error("Tokenizer lacks [CLS] or [SEP]");
  }

  return {
    labels,
    maxSequence: pinned.maxSequence,
    clsId,
    sepId,
    encodeWord: (word) => tokenizer.encode(word, { add_special_tokens: false }),
    infer: async (ids) => {
      const n = ids.length;
      const input_ids = new Tensor("int64", BigInt64Array.from(ids, BigInt), [1, n]);
      const attention_mask = new Tensor("int64", new BigInt64Array(n).fill(1n), [1, n]);
      const out = (await model({ input_ids, attention_mask })) as { logits: Tensor };
      return out.logits.data as Float32Array;
    },
  };
}
