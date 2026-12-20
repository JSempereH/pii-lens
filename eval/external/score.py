"""Scores the harness predictions on the external samples. Standard library plus eval/src.

    python -I eval/external/score.py

Reads eval/data/external_<id>.jsonl and eval/out/ext/<id>_<none|q8>.jsonl, writes
eval/results/external.json and prints the tables. `none` is the rules layer alone, `q8` is the
shipped configuration (rules plus the language model). Predictions are the merged spans.
"""

from __future__ import annotations

import json
import os
import sys
from collections import Counter, defaultdict
from pathlib import Path

EVAL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(EVAL / "src"))
from pii_eval.metrics import doc_counts, summarize, summarize_with_ci  # noqa: E402

SUFFIX = os.environ.get("EXT_SUFFIX", "")
# The fresh sample (EXT_SUFFIX) only exists for the two sampled sets. MultiGraSCCo is used whole.
DATASETS = ["nemotron-pii", "gretel-pii-masking-en"] + ([] if SUFFIX else ["multigrascco"])
CONFIGS = {"none": "rules only", "q8": "rules + model"}


def read(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def label_recall(docs: list[dict], preds: dict[str, list[dict]]) -> dict[str, dict]:
    """Per ORIGINAL label: share of its characters masked by anything, and of its spans touched."""
    tot: dict[str, Counter] = defaultdict(Counter)
    for d in docs:
        masked: set[int] = set()
        for p in preds[d["id"]]:
            masked.update(range(p["s"], p["e"]))
        for s in d["raw"]:
            chars = set(range(s["start"], s["end"]))
            c = tot[s["label"]]
            c["n"] += 1
            c["chars"] += len(chars)
            c["chars_hit"] += len(chars & masked)
            c["touched"] += 1 if chars & masked else 0
    return {
        k: {"spans": c["n"], "char_recall": c["chars_hit"] / c["chars"], "span_touched": c["touched"] / c["n"]}
        for k, c in sorted(tot.items(), key=lambda kv: -kv[1]["n"])
    }


def main() -> None:
    out: dict = {}
    for ds in DATASETS:
        docs = read(EVAL / "data" / f"external_{ds}{SUFFIX}.jsonl")
        if SUFFIX:  # a fresh sample only counts for documents the default sample did not contain
            seen = {d["id"] for d in read(EVAL / "data" / f"external_{ds}.jsonl")}
            docs = [d for d in docs if d["id"] not in seen]
            print(f"{ds}: {len(docs)} documents not in the default sample")
        for cfg, name in CONFIGS.items():
            rows = read(EVAL / "out" / "ext" / f"{ds}{SUFFIX}_{cfg}.jsonl")
            preds = {r["id"]: r["merged"] for r in rows if "id" in r}
            per_doc = [doc_counts(d["gold"], preds[d["id"]]) for d in docs]
            summary = summarize_with_ci(per_doc, n_boot=500, seed=7)
            ms = [r["ms"]["model"] + r["ms"]["rules"] for r in rows if "ms" in r]
            out[f"{ds}|{cfg}"] = {
                "documents": len(docs),
                "typed_scope": summary,
                "ms_per_doc_median": sorted(ms)[len(ms) // 2] if ms else None,
                "by_original_label": label_recall(docs, preds),
            }
            groups = sorted({d.get("group") for d in docs} - {None, "all"})
            if 1 < len(groups) <= 6:
                out[f"{ds}|{cfg}"]["by_group"] = {
                    g: {k: v for k, v in summarize([c for c, d in zip(per_doc, docs) if d.get("group") == g]).items()
                        if k in ("char_recall", "entity_recall", "entity_precision", "gold_entities")}
                    for g in groups
                }
            s = summary
            def fmt(k: str) -> str:
                m = s[k]
                return f"{m['value']:.3f} [{m['lo']:.3f}, {m['hi']:.3f}]"
            print(f"{ds:22} {name:14} char_recall {fmt('char_recall')}  entity_recall {fmt('entity_recall')}  "
                  f"precision {fmt('entity_precision')}  gold {int(s['_counts']['gold_entities'])}")
    for key, v in out.items():
        for g, m in v.get("by_group", {}).items():
            print(f"  {key:34} {g:8} char_recall {m['char_recall']:.3f}  entity_recall {m['entity_recall']:.3f}  precision {m['entity_precision']:.3f}")
    (EVAL / "results" / f"external{SUFFIX}.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    for ds in DATASETS:
        print(f"\n== {ds}: share of characters masked, by ORIGINAL label (rules / rules + model)")
        a, b = out[f"{ds}|none"]["by_original_label"], out[f"{ds}|q8"]["by_original_label"]
        for k, v in b.items():
            print(f"  {k:32} n={v['spans']:6}  {a[k]['char_recall']*100:5.1f}%  {v['char_recall']*100:5.1f}%")


if __name__ == "__main__":
    main()
