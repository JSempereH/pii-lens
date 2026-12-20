"""Effect of a stricter model threshold per type on the external data. Standard library plus eval/src.

    python -I eval/external/threshold_sweep.py

Drops model spans of one type whose score is below a threshold (the rules are untouched) and
re-scores. This is a post-hoc approximation of raising the decoder threshold, used to find
candidates; a candidate is then confirmed with a real run (EVAL_THRESHOLDS in the harness).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

EVAL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(EVAL / "src"))
from pii_eval.metrics import doc_counts, summarize  # noqa: E402

SETS = {
    "nemotron": ("external_nemotron-pii", "nemotron-pii_q8"),
    "nemotron_s777": ("external_nemotron-pii_s777", "nemotron-pii_s777_q8"),
    "gretel": ("external_gretel-pii-masking-en", "gretel-pii-masking-en_q8"),
    "gretel_s777": ("external_gretel-pii-masking-en_s777", "gretel-pii-masking-en_s777_q8"),
    "multigrascco": ("external_multigrascco", "multigrascco_q8"),
}
TYPES = ["PERSON", "ORG", "ADDRESS", "DATE"]
GRID = [0.5, 0.7, 0.8, 0.9, 0.95, 0.98]


def read(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def score(docs, rows, cut: dict[str, float]):
    preds = {r["id"]: r["merged"] for r in rows if "id" in r}
    per = []
    for d in docs:
        keep = [p for p in preds[d["id"]] if p["d"] != "model" or p["p"] >= cut.get(p["t"], 0.0)]
        per.append(doc_counts(d["gold"], keep))
    s = summarize(per)
    return s["char_recall"], s["entity_precision"], s["entity_recall"]


def main() -> None:
    out: dict = {}
    for name, (data, pred) in SETS.items():
        docs = read(EVAL / "data" / f"{data}.jsonl")
        rows = read(EVAL / "out" / "ext" / f"{pred}.jsonl")
        out[name] = {}
        print(f"\n== {name}   (char recall / entity precision / entity recall)")
        base = score(docs, rows, {})
        print(f"  {'all at 0.5':20} {base[0]*100:5.1f} {base[1]*100:5.1f} {base[2]*100:5.1f}")
        for t in TYPES:
            line = []
            for g in GRID[1:]:
                r = score(docs, rows, {t: g})
                out[name][f"{t}@{g}"] = r
                line.append(f"{g}: {r[0]*100:4.1f}/{r[1]*100:4.1f}")
            print(f"  {t:8}", "  ".join(line))
    (EVAL / "results" / "threshold_sweep.json").write_text(json.dumps(out, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
