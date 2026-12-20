"""Writes tests/fixtures/parity.json: what the Python GLiNER package computes for a few texts.

The Rust engine must reproduce it (tests/parity.rs). Only synthetic text: our own generated holdout
split (eval/data/holdout.jsonl) and sentences written for this test.

    python -I desktop/gliner/tests/make_fixtures.py <model dir>

Needs the evaluation environment of eval/comparison/README.md (gliner, onnxruntime).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import onnxruntime as ort

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "eval" / "comparison"))

feeds: list[dict] = []
_run = ort.InferenceSession.run


def run(self, out, feed, *a, **k):  # records what the model is given
    feeds.append({n: v.tolist() for n, v in feed.items() if n in ("input_ids", "words_mask", "text_lengths")})
    return _run(self, out, feed, *a, **k)


ort.InferenceSession.run = run
from desktop_models import GLINER_LABELS, Gliner  # noqa: E402

model = Gliner(sys.argv[1], 0.5)
holdout = [json.loads(l) for l in (ROOT / "eval" / "data" / "holdout.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
by_lang: dict[str, list[str]] = {}
for d in holdout:
    by_lang.setdefault(d["lang"], []).append(d["text"])
texts = [
    by_lang["en"][0],
    by_lang["es"][0],
    by_lang["fr"][0],
    by_lang["de"][0],
    by_lang["es"][1].upper(),
    "Hola, soy maria sanchez y vivo en la calle Mayor 12, 28013 Madrid. Mi DNI es 12345678Z.",
    "I, Andrés Morales, authorize Raúl Navarro to collect my PhD thesis.",
    "Café ☕ con José \U0001f600 Pérez-Gómez en Málaga; escribe a jose_perez@example.org.",
    "",
    "\n".join(by_lang["en"][1:6]),  # longer than one 1,000-character chunk
]
cases = []
for t in texts:
    feeds.clear()
    spans = model.predict(t)
    cases.append({"text": t, "spans": spans, "feeds": feeds[:1]})
out = {"labels": list(GLINER_LABELS), "threshold": 0.5, "chunk": [1000, 150], "cases": cases}
(Path(__file__).parent / "fixtures" / "parity.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
print(len(cases), "cases", [len(c["spans"]) for c in cases])
