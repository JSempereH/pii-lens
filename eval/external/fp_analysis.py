"""Where do the false positives come from? Standard library plus eval/src.

    python -I eval/external/fp_analysis.py [--dump N]

For every masked span of the shipped configuration (rules + model) on the external datasets, asks
what the corpus says about those characters:

  match      overlaps a mapped gold span of the same type (a true positive)
  retyped    overlaps a mapped gold span of another type (right place, other label)
  unmapped   overlaps an annotation we do not map (title, age, case number...): masked on purpose
  nothing    overlaps no annotation at all: a real false positive, or something the corpus missed

Only `nothing` is an error by the corpus' own standard. Writes eval/results/fp_analysis.json.
"""

from __future__ import annotations

import json
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

EVAL = Path(__file__).resolve().parent.parent
DATASETS = ["nemotron-pii", "gretel-pii-masking-en", "multigrascco"]


def read(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def overlaps(a0: int, a1: int, spans: list[dict]) -> list[dict]:
    return [s for s in spans if s["start"] < a1 and a0 < s["end"]]


def classify(pred: dict, doc: dict) -> str:
    gold = overlaps(pred["s"], pred["e"], doc["gold"])
    if any(g["type"] == pred["t"] for g in gold):
        return "match"
    if gold:
        return "retyped"
    if overlaps(pred["s"], pred["e"], doc["raw"]):
        return "unmapped"
    return "nothing"


def main() -> None:
    dump = int(sys.argv[sys.argv.index("--dump") + 1]) if "--dump" in sys.argv else 0
    rng = random.Random(11)
    result: dict = {}
    samples: list[dict] = []
    for ds in DATASETS:
        docs = {d["id"]: d for d in read(EVAL / "data" / f"external_{ds}.jsonl")}
        rows = [r for r in read(EVAL / "out" / "ext" / f"{ds}_q8.jsonl") if "id" in r]
        kinds: Counter = Counter()
        by_source: dict[str, Counter] = defaultdict(Counter)
        by_type: dict[str, Counter] = defaultdict(Counter)
        texts: dict[str, Counter] = defaultdict(Counter)
        nothing: list[dict] = []
        for r in rows:
            doc = docs[r["id"]]
            for p in r["merged"]:
                kind = classify(p, doc)
                src = "rule:" + p["r"] if p["d"] == "rules" or p.get("r") else p["d"]
                if p["d"] == "model":
                    src = "model"
                kinds[kind] += 1
                by_source[src][kind] += 1
                by_type[p["t"]][kind] += 1
                if kind == "nothing":
                    txt = doc["text"][p["s"] : p["e"]]
                    texts[p["t"]][txt.lower()] += 1
                    nothing.append({"ds": ds, "id": r["id"], "type": p["t"], "src": src,
                                    "score": p["p"], "text": txt,
                                    "ctx": doc["text"][max(0, p["s"] - 40) : p["e"] + 40].replace("\n", " ")})
        total = sum(kinds.values())
        result[ds] = {
            "masked_spans": total,
            "kinds": dict(kinds),
            "share_nothing": kinds["nothing"] / total,
            "by_type": {t: dict(c) for t, c in sorted(by_type.items())},
            "by_source": {s: dict(c) for s, c in sorted(by_source.items(), key=lambda kv: -sum(kv[1].values()))},
            "top_unlabeled_texts": {t: c.most_common(12) for t, c in texts.items()},
        }
        samples += rng.sample(nothing, min(dump, len(nothing))) if dump else []
        print(f"\n== {ds}: {total} masked spans")
        for k in ("match", "retyped", "unmapped", "nothing"):
            print(f"  {k:9} {kinds[k]:6}  {kinds[k]/total*100:5.1f}%")
        print("  by type (nothing / all):", {t: f"{c['nothing']}/{sum(c.values())}" for t, c in sorted(by_type.items())})
    (EVAL / "results" / "fp_analysis.json").write_text(json.dumps(result, indent=1, ensure_ascii=False), encoding="utf-8")
    if dump:
        out = Path(sys.argv[sys.argv.index("--out") + 1])
        out.write_text(json.dumps(samples, indent=0, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
