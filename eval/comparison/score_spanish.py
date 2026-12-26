"""Scores the synthetic Spanish documents (sentencias, decretos, nóminas, actas) for both apps.

    python -m pii_eval.spanish --out eval/data/spanish.jsonl          (with PYTHONPATH=eval/src)
    python -I eval/comparison/score_spanish.py eval/out/desktop

Reads `spanish_q8.jsonl` (run.eval.ts, the browser app) and `spanish_app.jsonl` (desktop.eval.ts, the
desktop app), and `spanish_web.jsonl` (gliner.eval.ts and then desktop.eval.ts, the browser app with
its larger model), and writes eval/results/spanish.json. `covered` is the share of values of each kind with
every letter and digit masked, whatever type the app gave them.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

EVAL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EVAL / "src"))
from pii_eval.metrics import doc_counts, summarize_with_ci  # noqa: E402

METRICS = ("char_recall", "char_precision", "entity_recall", "entity_precision")


def read(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def covered(docs: dict[str, dict], rows: list[dict], key: str) -> dict[str, dict]:
    total, whole = Counter(), Counter()
    for r in rows:
        d = docs[r["id"]]
        masked = {i for s in r[key] for i in range(s["s"], s["e"])}
        for g in d["gold"]:
            total[g["kind"]] += 1
            whole[g["kind"]] += all(i in masked or not d["text"][i].isalnum() for i in range(g["start"], g["end"]))
    return {k: {"values": total[k], "covered": whole[k] / total[k]} for k in sorted(total)}


def main(out: Path) -> None:
    docs = {d["id"]: d for d in read(EVAL / "data" / "spanish.jsonl")}
    result: dict = {}
    for name, file, key in (
        ("rules only", "spanish_q8", "rules"),
        ("browser", "spanish_q8", "merged"),
        ("browser, larger model", "spanish_web", "merged"),
        ("desktop", "spanish_app", "merged"),
    ):
        path = out / f"{file}.jsonl"
        if not path.exists():
            continue
        rows = [r for r in read(path) if "id" in r]
        s = summarize_with_ci([doc_counts(docs[r["id"]]["gold"], r[key]) for r in rows], n_boot=300, seed=7)
        result[name] = {"documents": len(rows), **{m: s[m] for m in METRICS}, "kinds": covered(docs, rows, key)}
        low = {k: f"{100 * v['covered']:.0f}" for k, v in result[name]["kinds"].items() if v["covered"] < 0.995}
        print(f"{name:10s} {len(rows)} docs, recall {100 * s['char_recall']['value']:.1f}, precision {100 * s['char_precision']['value']:.1f}, below 100%: {low}")
    (EVAL / "results" / "spanish.json").write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
