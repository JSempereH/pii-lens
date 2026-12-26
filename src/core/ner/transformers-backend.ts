import {
  AutoModel,
  AutoModelForTokenClassification,
  AutoTokenizer,
  Tensor,
  type ProgressInfo,
} from "@huggingface/transformers";
import type { NerBackend } from "./engine";
import { WEB_EXTENDED_MODEL } from "./extended";
import type { GlinerBackend } from "./gliner";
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

const longs = (values: readonly number[], dims: number[]): Tensor =>
  new Tensor("int64", BigInt64Array.from(values, BigInt), dims);

/** The larger model (GLiNER). transformers.js has no class for it, so its raw inputs are built here. */
export async function loadGlinerBackend(
  onProgress?: (progress: LoadProgress) => void,
  device: "wasm" | "cpu" = "wasm",
): Promise<GlinerBackend> {
  const { repo, revision, weights } = WEB_EXTENDED_MODEL;
  const progress_callback = (info: ProgressInfo): void => {
    if (info.status === "progress_total") onProgress?.({ loaded: info.loaded, total: info.total });
  };
  const tokenizer = await AutoTokenizer.from_pretrained(repo, { revision });
  const model = await AutoModel.from_pretrained(repo, {
    revision,
    progress_callback,
    model_file_name: weights,
    // The file is already quantized: "fp32" only means that no suffix is added to its name.
    dtype: "fp32",
    use_external_data_format: true,
    device,
  });
  const special = (token: string): number => {
    const [id, ...more] = tokenizer.encode(token, { add_special_tokens: false });
    if (id === undefined || more.length > 0) throw new Error(`Tokenizer lacks ${token}`);
    return id;
  };
  special("<<ENT>>");
  special("<<SEP>>");
  return {
    clsId: special("[CLS]"),
    sepId: special("[SEP]"),
    encodeWord: (word) => tokenizer.encode(word, { add_special_tokens: false }),
    infer: async ({ inputIds, wordsMask, words, spanIdx, spanMask }) => {
      const n = inputIds.length;
      const spans = spanMask.length;
      const out = (await model({
        input_ids: longs(inputIds, [1, n]),
        attention_mask: new Tensor("int64", new BigInt64Array(n).fill(1n), [1, n]),
        words_mask: longs(wordsMask, [1, n]),
        text_lengths: longs([words], [1, 1]),
        span_idx: longs(spanIdx, [1, spans, 2]),
        span_mask: new Tensor("bool", Uint8Array.from(spanMask, Number), [1, spans]),
      })) as { logits: Tensor };
      return out.logits.data as Float32Array;
    },
  };
}
