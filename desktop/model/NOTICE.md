# Extended-detection model: notice

The desktop app's extended detection uses a file derived from **`urchade/gliner_multi_pii-v1`**
(https://huggingface.co/urchade/gliner_multi_pii-v1), revision
`1fcf13e85f4eef5394e1fcd406cf2ca9ea82351d`, published under the Apache License 2.0
(`LICENSE-Apache-2.0.txt` in this folder).

Changes made for PII Lens:

- `model_quantized.onnx`: the model exported to ONNX and quantized with weight-only 8-bit
  quantization (embeddings as 8-bit Gather, linear layers as block-wise 8-bit MatMulNBits) by
  `eval/comparison/quantize_gliner.py`, with the library versions in `desktop/requirements-model.txt`.
  Its outputs match the original model on the evaluation sets (`eval/comparison/README.md`).
- `tokenizer.json`: the tokenizer the model uses, as the `gliner` package's export saves it: the
  tokenizer of `microsoft/mdeberta-v3-base` (https://huggingface.co/microsoft/mdeberta-v3-base, MIT
  license, `LICENSE-MIT-mdeberta.txt` in this folder) with the model's added prompt tokens.

These files are not covered by the EUPL-1.2 license of PII Lens. The model keeps the Apache License
2.0 and the tokenizer its MIT license.
