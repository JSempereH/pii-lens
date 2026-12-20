"""Exports urchade/gliner_multi_pii-v1 to ONNX and quantizes it (desktop comparison, see README).

    python -I eval/comparison/quantize_gliner.py <model dir> <out dir> <bits: 4 or 8>

Plain dynamic int8 quantization (GLiNER's own `export_to_onnx(quantize=True)`, or per channel)
breaks this model: scores fall from about 1.0 to 0.3 to 0.6 and most entities are lost. What works is
weight-only quantization: the embedding table (most of the size, a 250,000-word vocabulary) as int8
through Gather, and every other weight matrix block-wise as `bits` (MatMulNBits, activations stay in
float). 8 bits: 366 MB, same results as the original. 4 bits: 318 MB, loses recall on clinical text.
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

import onnx
from gliner import GLiNER
from onnxruntime.quantization import QuantType, quantize_dynamic
from onnxruntime.quantization.matmul_nbits_quantizer import DefaultWeightOnlyQuantConfig, MatMulNBitsQuantizer


def main() -> None:
    src, out, bits = Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3])
    fp32 = out / "fp32"
    GLiNER.from_pretrained(str(src)).export_to_onnx(fp32, quantize=False)
    out.mkdir(parents=True, exist_ok=True)
    gather = out / "gather.onnx"
    quantize_dynamic(fp32 / "model.onnx", gather, weight_type=QuantType.QUInt8, op_types_to_quantize=["Gather"])
    q = MatMulNBitsQuantizer(onnx.load(gather), algo_config=DefaultWeightOnlyQuantConfig(block_size=32, is_symmetric=True, bits=bits))
    q.process()
    q.model.save_model_to_file(str(out / "model_quantized.onnx"), use_external_data_format=False)
    os.remove(gather)
    for name in ("gliner_config.json", "tokenizer.json", "tokenizer_config.json"):
        shutil.copy(fp32 / name, out / name)
    print(out / "model_quantized.onnx", os.path.getsize(out / "model_quantized.onnx") / 1e6, "MB")


if __name__ == "__main__":
    main()
