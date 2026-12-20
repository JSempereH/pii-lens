"""Scores Presidio and PII Lens on the same documents (the languages Presidio ran on)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from pii_eval.run import evaluate, load_preds, per_type, read_jsonl  # noqa: E402

R = Path(__file__).resolve().parents[1] / "results"
docs = read_jsonl(Path(__file__).resolve().parents[1] / "data" / "test.jsonl")
pres, meta = load_preds(R / "predictions_presidio.jsonl")
lens, _ = load_preds(R / "predictions_test_q8.jsonl")
subset = [d for d in docs if d["id"] in pres]
systems = {
    "Presidio (default, spaCy lg)": lambda d: pres[d["id"]]["spans"],
    "PII Lens rules": lambda d: lens[d["id"]]["rules"],
    "PII Lens rules + model (q8)": lambda d: lens[d["id"]]["merged"],
}
out: dict = {"documents": len(subset), "languages": meta["presidio_languages"], "systems": {}}
for name, fn in systems.items():
    summary, _ = evaluate(subset, fn)
    out["systems"][name] = {"summary": summary, "by_type": per_type(subset, fn)}
(R / "comparison_presidio.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
print(json.dumps({k: v["summary"] for k, v in out["systems"].items()}, indent=1)[:3500])
for name, v in out["systems"].items():
    print("\n", name)
    for t, m in sorted(v["by_type"].items()):
        print(f"  {t:12s}", {k: (round(x, 3) if isinstance(x, float) else x) for k, x in m.items()})

# Breakdown by casing and language (character recall, the recall-first metric).
from pii_eval.run import breakdown  # noqa: E402

split: dict = {}
for name, fn in systems.items():
    split[name] = {
        "by_case": breakdown(subset, fn, lambda d: d["case"]),
        "by_language": breakdown(subset, fn, lambda d: d["lang"]),
    }
out["breakdown"] = split
(R / "comparison_presidio.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
for name, v in split.items():
    print("\n", name)
    for k in ("by_case", "by_language"):
        print("  ", k, {g: round(m["char_recall"] * 100, 1) for g, m in v[k].items()})
