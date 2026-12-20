"""Scores candidate NER models, with and without hiding rule-validated values from them.

Input: results written by eval/harness/models.eval.ts into a directory, one file per
`<model>_<premask>.jsonl`. Output: eval/results/comparison_models.json and a printed table.
Run:  python -I eval/comparison/score_models.py <directory with the predictions>
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from pii_eval.run import breakdown, evaluate, latency, load_preds, per_type, read_jsonl  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
src = Path(sys.argv[1])
docs = read_jsonl(ROOT / "data" / "test.jsonl")
NAMES = {"distilbert": "DistilBERT (current, 138 MB)", "rampart": "Rampart (14.7 MB)", "newmean": "newmean-pii-small (7.1 MB)"}
out: dict = {"documents": len(docs), "systems": {}}
KEYS = ("char_recall", "char_precision", "entity_recall", "entity_precision", "entity_f1")

for model in NAMES:
    for pm in ("0", "1"):
        f = src / f"{model}_{pm}.jsonl"
        if not f.exists():
            continue
        preds, meta = load_preds(f)
        label = NAMES[model] + (", rules first" if pm == "1" else "")
        for layer, tag in (("model", "model only"), ("merged", "rules + model")):
            fn = lambda d, layer=layer: preds[d["id"]][layer]
            summary, _ = evaluate(docs, fn)
            out["systems"][f"{label} | {tag}"] = {
                "summary": {k: summary[k] for k in KEYS},
                "by_type": per_type(docs, fn),
                "by_language": breakdown(docs, fn, lambda d: d["lang"]),
                "by_case": breakdown(docs, fn, lambda d: d["case"]),
                "model_ms": latency(preds, "model"),
            }
(ROOT / "results" / "comparison_models.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")

def pct(x: dict | float) -> str:
    v = x["value"] if isinstance(x, dict) else x
    return f"{100 * v:5.1f}%"

print(f"{'system':62s} " + " ".join(f"{k:>15s}" for k in KEYS) + "  ms/doc")
for name, v in out["systems"].items():
    print(f"{name:62s} " + " ".join(f"{pct(v['summary'][k]):>15s}" for k in KEYS) + f"  {v['model_ms']['mean_ms']:.1f}")
