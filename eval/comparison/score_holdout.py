"""Scores the fresh holdout split (seed 303): PII Lens with and without recasing, and Presidio."""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from pii_eval.run import breakdown, evaluate, load_preds, per_type, read_jsonl  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
R = ROOT / "results"
docs = read_jsonl(ROOT / "data" / "holdout.jsonl")
auto, _ = load_preds(R / "predictions_holdout_recase_auto.jsonl")
off, _ = load_preds(R / "predictions_holdout_recase_off.jsonl")
pres, meta = load_preds(R / "predictions_holdout_presidio.jsonl")
non_de = [d for d in docs if d["id"] in pres]

def run(name, ds, fn):
    summary, _ = evaluate(ds, fn)
    return {
        "documents": len(ds),
        "summary": summary,
        "by_case": breakdown(ds, fn, lambda d: d["case"]),
        "by_language": breakdown(ds, fn, lambda d: d["lang"]),
        "by_type": per_type(ds, fn),
    }

out = {
    "seed": 303,
    "all_languages": {
        "rules + model, recasing on": run("on", docs, lambda d: auto[d["id"]]["merged"]),
        "rules + model, recasing off": run("off", docs, lambda d: off[d["id"]]["merged"]),
    },
    "without_german": {
        "Presidio (default)": run("p", non_de, lambda d: pres[d["id"]]["spans"]),
        "rules + model, recasing on": run("on", non_de, lambda d: auto[d["id"]]["merged"]),
        "rules + model, recasing off": run("off", non_de, lambda d: off[d["id"]]["merged"]),
    },
}
(R / "holdout.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
for scope in ("all_languages", "without_german"):
    print(scope)
    for name, v in out[scope].items():
        s = v["summary"]
        print(f"  {name:32s} n={v['documents']}", {k: round(s[k]["value"] * 100, 1) for k in ("char_recall", "char_precision", "entity_recall", "entity_precision", "entity_f1")})
        print("     case", {k: round(m["char_recall"] * 100, 1) for k, m in v["by_case"].items()}, "lang", {k: round(m["char_recall"] * 100, 1) for k, m in v["by_language"].items()})
        print("     typed recall", {t: round(m["recall_typed"] * 100) for t, m in sorted(v["by_type"].items())})
