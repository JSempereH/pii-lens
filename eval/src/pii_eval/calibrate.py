"""Conformal calibration of the NER decision threshold, per entity type.

Goal: let the user ask for "miss at most alpha of the entities" and get a threshold that
delivers it, with a finite-sample argument instead of a hopeful guess.

Method (split conformal, class-conditional, a.k.a. Mondrian):

* Calibration is done per GROUP, where the group is something observable at run time: the
  casing of the text (properly cased, all lowercase, all uppercase). A cased NER model is
  blind to names in lowercase text, so a single threshold for everything cannot reach a
  small miss rate except by flagging every word. Conditioning on the group gives a real
  guarantee where one exists, and an honest "unattainable" where it does not.
* For every gold entity of type T in the calibration split, the score s_i is the largest
  P(entity) among the words it covers whose most likely type is T (0 if there is none).
  The model detects entity i at threshold tau exactly when s_i >= tau.
* With n calibration entities of type T and k = floor(alpha * (n + 1)), choose tau as the
  k-th smallest score (tau = 0 if k < 1). If a new entity of type T is exchangeable with
  the calibration ones, then P(s_new >= tau) >= 1 - alpha. That is a statement about
  the *marginal* miss rate over entities, not about any single document.

What it does NOT promise, and the evaluation checks: exchangeability. Real text, other
languages, other casing, or other domains break it. The shifted test subsets below show
the guarantee failing, which is the point of reporting them.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
from collections import Counter
from pathlib import Path

from .metrics import bootstrap
from .run import CAL_SEED, ROOT, TEST_SEED, load_preds, read_jsonl, run_harness

ALPHAS = (0.01, 0.005, 0.001)
GROUPS = {"cased": "orig", "lowercase": "lower", "uppercase": "upper"}  # group -> dataset case tag
# gold (type, kind) the model is responsible for -> model label
TARGETS = {"PER": ("PERSON", None), "ORG": ("ORG", None), "LOC": ("ADDRESS", "place")}
FLOOR = 0.005  # below this a threshold flags (almost) every word, so the target is unreachable


def entity_score(words: list[list], start: int, end: int, label: str) -> float:
    best = 0.0
    for ws, we, p, top in words:
        if ws < end and start < we and top == label:
            best = max(best, p)
    return best


def conformal_threshold(scores: list[float], alpha: float) -> float:
    k = math.floor(alpha * (len(scores) + 1))
    if k < 1:
        return 0.0
    return sorted(scores)[k - 1]


def calibrate(cal_docs: list[dict], preds: dict[str, dict]) -> dict:
    """Thresholds per label and casing group, from the calibration split."""
    out: dict = {}
    for label in TARGETS:
        out[label] = {}
        for group, case in GROUPS.items():
            scores: list[float] = []
            for d in cal_docs:
                if d["case"] != case:
                    continue
                words = preds[d["id"]]["words"]
                for g in d["gold"]:
                    type_, kind = TARGETS[label]
                    if g["type"] == type_ and (kind is None or g["kind"] == kind):
                        scores.append(entity_score(words, g["start"], g["end"], label))
            out[label][group] = {
                "n": len(scores),
                "share_with_zero_score": sum(1 for v in scores if v < FLOOR) / len(scores) if scores else float("nan"),
                "thresholds": {f"{a:.3f}": conformal_threshold(scores, a) for a in ALPHAS},
            }
    return out


def usable(threshold: float) -> float:
    """The threshold actually applied.

    Never below the floor (it would flag every word). Never above the default 0.5 either: a
    conformal threshold above 0.5 only means the model is so confident that 0.5 already meets
    the target, and a profile called "high recall" must not be LESS sensitive than the default.
    Lowering a threshold can only raise recall, so the guarantee still holds.
    """
    return min(max(threshold, FLOOR), 0.5)


def model_counts(doc: dict, pred: dict, label: str) -> Counter[str]:
    type_, kind = TARGETS[label]
    gold = [g for g in doc["gold"] if g["type"] == type_ and (kind is None or g["kind"] == kind)]
    preds = [p for p in pred["model"] if p["t"] == type_]
    c: Counter[str] = Counter(n=len(gold), p=len(preds))
    for g in gold:
        if any(p["s"] < g["end"] and g["start"] < p["e"] for p in preds):
            c["hit"] += 1
    for p in preds:
        if any(p["s"] < g["end"] and g["start"] < p["e"] for g in gold):
            c["tp"] += 1
    return c


def recall_of(counts) -> float:
    n = sum(c["n"] for c in counts)
    return sum(c["hit"] for c in counts) / n if n else float("nan")


def precision_of(counts) -> float:
    p = sum(c["p"] for c in counts)
    return sum(c["tp"] for c in counts) / p if p else float("nan")


def evaluate(test_docs: list[dict], preds: dict[str, dict], label: str, subset=lambda d: True) -> dict:
    counts = [model_counts(d, preds[d["id"]], label) for d in test_docs if subset(d)]
    lo, hi = bootstrap(counts, recall_of, n_boot=500, seed=3)
    return {"recall": recall_of(counts), "recall_lo": lo, "recall_hi": hi, "precision": precision_of(counts), "gold": sum(c["n"] for c in counts)}


def entity_scores_by_doc(docs: list[dict], preds: dict[str, dict], group_case: str = "orig") -> list[dict[str, list[float]]]:
    """Per document (of one casing group): the conformal score of each gold entity, by label."""
    out = []
    for d in docs:
        if d["case"] != group_case:
            continue
        words = preds[d["id"]]["words"]
        per: dict[str, list[float]] = {label: [] for label in TARGETS}
        for g in d["gold"]:
            for label, (type_, kind) in TARGETS.items():
                if g["type"] == type_ and (kind is None or g["kind"] == kind):
                    per[label].append(entity_score(words, g["start"], g["end"], label))
        out.append(per)
    return out


def coverage_check(pool: list[dict[str, list[float]]], label: str, alpha: float, repeats: int = 500, seed: int = 11) -> dict:
    """Validates the guarantee itself by re-splitting the pooled documents at random.

    The guarantee is about the miss rate averaged over random calibration draws, so a single split can
    land away from alpha, especially when entities are strongly correlated inside documents. Splitting
    by DOCUMENT (the unit of dependence) and repeating shows both the average and the spread.
    """
    import random

    rng = random.Random(seed)
    misses: list[float] = []
    for _ in range(repeats):
        order = list(range(len(pool)))
        rng.shuffle(order)
        half = len(order) // 2
        cal = [s for i in order[:half] for s in pool[i][label]]
        tau = conformal_threshold(cal, alpha)
        test = [s for i in order[half:] for s in pool[i][label]]
        if test:
            misses.append(sum(1 for s in test if s < tau) / len(test))
    misses.sort()
    n = len(misses)
    return {
        "alpha": alpha,
        "repeats": n,
        "mean_miss": sum(misses) / n,
        "p05": misses[int(0.05 * (n - 1))],
        "p95": misses[int(0.95 * (n - 1))],
        "share_of_splits_within_alpha": sum(1 for m in misses if m <= alpha) / n,
    }


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="pii_eval calibrate")
    ap.add_argument("--out", default=str(ROOT / "eval" / "results"))
    ap.add_argument("--data", default=str(ROOT / "eval" / "data"))
    ap.add_argument("--cache", default=str(ROOT / "eval" / ".model-cache"))
    ap.add_argument("--npx", default="npx")
    ap.add_argument("--reuse", action="store_true", help="reuse prediction files that already exist")
    ap.add_argument("--app-json", default=str(ROOT / "src" / "core" / "ner" / "calibration.json"))
    args = ap.parse_args(argv)
    out, data = Path(args.out), Path(args.data)

    cal_docs = read_jsonl(data / "calibration.jsonl")
    cal_preds, _ = load_preds(out / "predictions_calibration_q8.jsonl")
    cal = calibrate(cal_docs, cal_preds)
    test_docs = read_jsonl(data / "test.jsonl")

    result: dict = {
        "method": "split conformal, class-conditional (Mondrian), score = max P(entity) over the entity's words of the right type",
        "calibration": {"seed": CAL_SEED, "documents": len(cal_docs)},
        "test": {"seed": TEST_SEED, "documents": len(test_docs)},
        "labels": cal,
        "default_threshold": 0.5,
        "evaluation": {},
    }

    # The thresholds applied are the ones calibrated for properly cased text. The same thresholds are
    # then evaluated on lowercase and uppercase test documents, which is a deliberate distribution shift.
    settings: dict[str, dict | None] = {"default 0.5": None}
    for a in ALPHAS:
        settings[f"alpha {a:.3f}"] = {label: usable(cal[label]["cased"]["thresholds"][f"{a:.3f}"]) for label in TARGETS}
    # Raw conformal thresholds (only floored, not clamped to 0.5): this is the actual test of the method,
    # because the profiles above are deliberately more sensitive than the conformal threshold.
    for a in (0.01, 0.005):
        settings[f"raw alpha {a:.3f}"] = {label: max(cal[label]["cased"]["thresholds"][f"{a:.3f}"], FLOOR) for label in TARGETS}
    for name, thresholds in settings.items():
        path = out / f"predictions_test_calibrated_{name.replace(' ', '_')}.jsonl"
        env_extra = {} if thresholds is None else {"EVAL_THRESHOLDS": json.dumps(thresholds)}
        os.environ.update(env_extra)
        try:
            if not (args.reuse and path.exists()):
                run_harness(args.npx, data / "test.jsonl", path, "q8", args.cache, words=False)
        finally:
            os.environ.pop("EVAL_THRESHOLDS", None)
        preds, _ = load_preds(path)
        result["evaluation"][name] = {"thresholds": thresholds}
        for label in TARGETS:
            result["evaluation"][name][label] = {
                "all": evaluate(test_docs, preds, label),
                "original case": evaluate(test_docs, preds, label, lambda d: d["case"] == "orig"),
                "lowercase (shift)": evaluate(test_docs, preds, label, lambda d: d["case"] == "lower"),
                "uppercase (shift)": evaluate(test_docs, preds, label, lambda d: d["case"] == "upper"),
            }
        print(f"calibrated run {name} done", file=sys.stderr)

    # Validate the method itself over many random re-splits of the pooled, properly cased documents.
    test_words = out / "predictions_test_q8_words.jsonl"
    if not (args.reuse and test_words.exists()):
        run_harness(args.npx, data / "test.jsonl", test_words, "q8", args.cache, words=True)
    test_preds, _ = load_preds(test_words)
    pool = entity_scores_by_doc(cal_docs, cal_preds) + entity_scores_by_doc(test_docs, test_preds)
    result["coverage_check"] = {
        label: {f"{a:.3f}": coverage_check(pool, label, a) for a in (0.01, 0.005)} for label in TARGETS
    }

    (out / "calibration.json").write_text(json.dumps(result, indent=2), encoding="utf-8")

    observed = {k: result["evaluation"]["alpha 0.005"][k]["original case"]["recall"] for k in TARGETS}
    gain = {k: result["evaluation"]["alpha 0.001"][k]["original case"]["recall"] - result["evaluation"]["default 0.5"][k]["original case"]["recall"] for k in TARGETS}
    note = "; ".join(f"{k} {100 * v:.1f}%" for k, v in observed.items())
    profiles = {
        "balanced": {"description": "Default decision threshold 0.5", "thresholds": {label: 0.5 for label in TARGETS}},
        "high-recall": {"description": f"Calibrated to miss at most 0.5% of entities per type on cased synthetic text (observed recall: {note})", "alpha": 0.005, "thresholds": settings["alpha 0.005"]},
        "max-recall": {"description": f"Calibrated to miss at most 0.1% per type on cased synthetic text. Measured gain over Balanced on cased text: {max(gain.values()) * 100:+.2f} points at most, because the entities still missed are ones the model scores at about zero", "alpha": 0.001, "thresholds": settings["alpha 0.001"]},
    }
    app = {
        "schema": "pii-lens.calibration.v1",
        "model": "Xenova/distilbert-base-multilingual-cased-ner-hrl@c2a4dbf",
        "method": result["method"],
        "calibration": {"dataset": "synthetic, seed %d" % CAL_SEED, "documents": len(cal_docs), "group": "properly cased text", "entities": {k: v["cased"]["n"] for k, v in cal.items()}},
        "caveat": "Calibrated on synthetic, properly cased text. The model cannot see names in all-lowercase or all-uppercase text, and no threshold fixes that.",
        "profiles": profiles,
    }
    Path(args.app_json).write_text(json.dumps(app, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out / 'calibration.json'} and {args.app_json}", file=sys.stderr)


if __name__ == "__main__":
    main()
