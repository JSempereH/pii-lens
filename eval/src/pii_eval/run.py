"""Runs the whole evaluation: data, detectors (real TypeScript code), metrics, report."""

from __future__ import annotations

import argparse
import json
import os
import statistics
import subprocess
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

from . import baselines
from .dataset import generate, write_jsonl
from .metrics import doc_counts, summarize_with_ci, type_counts, summarize

ROOT = Path(__file__).resolve().parents[3]
CAL_SEED, TEST_SEED = 101, 202


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def run_harness(npx: str, dataset: Path, out: Path, dtype: str, cache: str, words: bool, threshold: float | None = None) -> float:
    env = dict(os.environ, EVAL_INPUT=str(dataset), EVAL_OUTPUT=str(out), EVAL_DTYPE=dtype, EVAL_CACHE=cache, EVAL_WORDS="1" if words else "0")
    if threshold is not None:
        env["EVAL_THRESHOLD"] = str(threshold)
    t0 = time.time()
    subprocess.run([npx, "vitest", "run", "--config", "eval/vitest.config.ts"], cwd=ROOT, env=env, check=True, stdout=subprocess.DEVNULL)
    return time.time() - t0


def load_preds(path: Path) -> tuple[dict[str, dict], dict]:
    rows = read_jsonl(path)
    meta = next((r["meta"] for r in rows if "meta" in r), {})
    return {r["id"]: r for r in rows if "id" in r}, meta


def evaluate(docs: list[dict], preds_for: callable) -> tuple[dict, list[Counter]]:
    per_doc = [doc_counts(d["gold"], preds_for(d)) for d in docs]
    return summarize_with_ci(per_doc, n_boot=500, seed=7), per_doc


def breakdown(docs: list[dict], preds_for: callable, key: callable) -> dict[str, dict]:
    groups: dict[str, list[Counter]] = defaultdict(list)
    for d in docs:
        groups[key(d)].append(doc_counts(d["gold"], preds_for(d)))
    return {k: {m: v for m, v in summarize(c).items() if m in ("char_recall", "entity_recall", "entity_precision", "entity_f1", "gold_entities")} for k, c in sorted(groups.items())}


def per_type(docs: list[dict], preds_for: callable) -> dict[str, dict]:
    tot: dict[str, Counter] = defaultdict(Counter)
    for d in docs:
        for t, c in type_counts(d["gold"], preds_for(d)).items():
            tot[t].update(c)
    return {
        t: {
            "n": c["n"],
            "recall_typed": c["hit_typed"] / c["n"],
            "recall_any_type": c["hit_any"] / c["n"],
            "char_recall": c["chars_hit"] / c["chars"] if c["chars"] else float("nan"),
        }
        for t, c in sorted(tot.items())
    }


def latency(preds: dict[str, dict], key: str) -> dict[str, float]:
    ms = [p["ms"][key] for p in preds.values()]
    ms_sorted = sorted(ms)
    return {"mean_ms": statistics.fmean(ms), "median_ms": statistics.median(ms), "p95_ms": ms_sorted[int(0.95 * (len(ms) - 1))]}


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="pii_eval run")
    ap.add_argument("--out", default=str(ROOT / "eval" / "results"))
    ap.add_argument("--data", default=str(ROOT / "eval" / "data"))
    ap.add_argument("--cache", default=str(ROOT / "eval" / ".model-cache"))
    ap.add_argument("--n", type=int, default=1500)
    ap.add_argument("--dtypes", default="q8,fp16,fp32")
    ap.add_argument("--npx", default="npx")
    ap.add_argument("--rules-only", action="store_true", help="skip the model (no download)")
    args = ap.parse_args(argv)

    out, data = Path(args.out), Path(args.data)
    out.mkdir(parents=True, exist_ok=True)
    data.mkdir(parents=True, exist_ok=True)
    cal_path, test_path = data / "calibration.jsonl", data / "test.jsonl"
    write_jsonl(generate(CAL_SEED, args.n, "c"), str(cal_path))
    write_jsonl(generate(TEST_SEED, args.n, "t"), str(test_path))
    test = read_jsonl(test_path)

    dtypes = [] if args.rules_only else [d for d in args.dtypes.split(",") if d]
    runs: dict[str, tuple[dict[str, dict], dict]] = {}
    seconds: dict[str, float] = {}
    for dtype in dtypes or ["none"]:
        path = out / f"predictions_test_{dtype}.jsonl"
        seconds[dtype] = run_harness(args.npx, test_path, path, dtype, args.cache, words=False)
        runs[dtype] = load_preds(path)
        print(f"harness {dtype}: {seconds[dtype]:.0f}s", file=sys.stderr)
    if dtypes:  # the calibration split is needed by the calibration step (milestone 6)
        run_harness(args.npx, cal_path, out / "predictions_calibration_q8.jsonl", "q8", args.cache, words=True)
        run_harness(args.npx, test_path, out / "predictions_test_q8_words.jsonl", "q8", args.cache, words=True)

    base = next(iter(runs.values()))[0]

    def sel(layer: str, source: dict[str, dict]):
        return lambda d: source[d["id"]][layer]

    systems: dict[str, callable] = {
        "naive (regex + capitalized words)": lambda d: baselines.naive_all(d["text"]),
        "PII Lens rules": sel("rules", base),
    }
    for dtype in dtypes:
        systems[f"model only ({dtype})"] = sel("model", runs[dtype][0])
        systems[f"rules + model ({dtype})"] = sel("merged", runs[dtype][0])

    results: dict = {
        "dataset": {"seed": TEST_SEED, "documents": len(test), "gold_entities": sum(len(d["gold"]) for d in test)},
        "systems": {},
        "latency": {},
    }
    headline = "rules + model (q8)" if "q8" in dtypes else "PII Lens rules"
    for name, fn in systems.items():
        summary, _ = evaluate(test, fn)
        results["systems"][name] = {"summary": summary, "by_type": per_type(test, fn)}
        if name == headline:
            results["headline"] = {
                "name": name,
                "by_language": breakdown(test, fn, lambda d: d["lang"]),
                "by_case": breakdown(test, fn, lambda d: d["case"]),
            }
    for dtype in dtypes:
        preds, meta = runs[dtype]
        results["latency"][dtype] = {**latency(preds, "model"), "load_s": meta.get("loadMs", 0) / 1000, "weights_note": "Node onnxruntime CPU, not a browser"}
    results["latency"]["rules"] = latency(base, "rules")
    (out / "results.json").write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {out / 'results.json'}", file=sys.stderr)


if __name__ == "__main__":
    main()
