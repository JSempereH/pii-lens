"""Measures the step that masks every other mention of a value found once (src/core/repeats.ts).

    python -I eval/comparison/score_repeats.py eval/out/desktop

Reads, for each set of score_desktop.py, `<set>_q8.jsonl` (run.eval.ts, the browser app) and
`<set>_app.jsonl` (desktop.eval.ts, the desktop app). Both hold `layers` (without the step) and
`merged` (with it, what the app shows). Writes eval/results/repeats.json.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

EVAL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EVAL / "src"))
from pii_eval.metrics import doc_counts, summarize_with_ci  # noqa: E402

SETS = {
    "nemotron": "external_nemotron-pii_s777",
    "gretel": "external_gretel-pii-masking-en_s777",
    "multigrascco": "external_multigrascco",
    "holdout": "holdout",
}
METRICS = ("char_recall", "char_precision", "entity_recall", "entity_precision")


def read(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def main(out: Path) -> None:
    result: dict = {}
    print(f"{'set, app (documents)':34s} {'char recall':>16s} {'char precision':>16s}")
    for name, file in SETS.items():
        docs = {d["id"]: d for d in read(EVAL / "data" / f"{file}.jsonl")}
        for app, suffix in (("browser", "q8"), ("desktop", "app")):
            path = out / f"{name}_{suffix}.jsonl"
            if not path.exists():
                continue
            rows = [r for r in read(path) if "id" in r]
            cell = {}
            for key in ("layers", "merged"):
                s = summarize_with_ci([doc_counts(docs[r["id"]]["gold"], r[key]) for r in rows], n_boot=300, seed=7)
                cell[key] = {m: s[m] for m in METRICS}
            result[f"{name}|{app}"] = {"documents": len(rows), "without": cell["layers"], "with": cell["merged"]}
            pair = lambda m: f"{100 * cell['layers'][m]['value']:.1f} -> {100 * cell['merged'][m]['value']:.1f}"  # noqa: E731
            print(f"{name + ', ' + app + ' (' + str(len(rows)) + ')':34s} {pair('char_recall'):>16s} {pair('char_precision'):>16s}")
    (EVAL / "results" / "repeats.json").write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
