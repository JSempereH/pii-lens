"""Samples documents for, and scores, the desktop model comparison (desktop_models.py).

    python -I eval/comparison/score_desktop.py sample <out dir>   # writes <set>.ids and <set>.llm.ids
    python -I eval/comparison/score_desktop.py score <out dir>    # writes eval/results/comparison_desktop.json

Sets: the fresh Nemotron-PII and Gretel samples (seed 777, only documents not in the default sample,
as in eval/external), MultiGraSCCo and our own holdout split (seed 303). The same documents are
scored for every system. The LLM runs on a smaller subset because it is slow on CPU; its rows are
compared with the other systems on that same subset.

`<out dir>/<set>_app.jsonl`, when present, is the desktop app's real pipeline (eval/harness/desktop.eval.ts
over the Rust engine's output) and is scored as its own row.

Baseline: `<out dir>/<set>_q8.jsonl`, written by eval/harness/run.eval.ts with the current code
(rules, DistilBERT, merged). A candidate's spans are combined with it the way the app would combine a
third layer: overlapping spans are joined into their union (docs/decisions/0004-merge-policy.md).
"""

from __future__ import annotations

import json
import random
import statistics
import sys
from collections import Counter
from pathlib import Path

EVAL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EVAL / "src"))
from pii_eval.metrics import summarize_with_ci, doc_counts, type_counts  # noqa: E402

SETS = {
    "nemotron": ("external_nemotron-pii_s777", "external_nemotron-pii", 150, 30),
    "gretel": ("external_gretel-pii-masking-en_s777", "external_gretel-pii-masking-en", 150, 30),
    "multigrascco": ("external_multigrascco", None, 50, 10),
    "holdout": ("holdout", None, 150, 30),
}
CANDIDATES = ["gliner-pii-large", "gliner-multi-pii", "gliner-multi-pii-q4", "gliner-multi-pii-q8", "gliner2-pii", "bardsai-v3", "qwen3-4b"]
LAYER = {"rules": 1, "model": 0}
PRECEDENCE = ["IBAN", "CREDIT_CARD", "ID_NUMBER", "EMAIL", "URL", "IP", "PHONE", "DATE", "ADDRESS", "PERSON", "ORG", "CUSTOM"]


def read(path: Path) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def sample(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for name, (file, default, n, n_llm) in SETS.items():
        docs = read(EVAL / "data" / f"{file}.jsonl")
        if default:
            seen = {d["id"] for d in read(EVAL / "data" / f"{default}.jsonl")}
            docs = [d for d in docs if d["id"] not in seen]
        ids = [d["id"] for d in docs]
        rng = random.Random(1212)
        rng.shuffle(ids)
        ids = ids[:n]
        (out / f"{name}.ids").write_text("\n".join(ids) + "\n")
        (out / f"{name}.llm.ids").write_text("\n".join(ids[:n_llm]) + "\n")
        print(name, len(ids), n_llm)


def merge(spans: list[dict]) -> list[dict]:
    """ADR 0004 in short: overlapping spans become their union, typed by the highest layer's best span."""
    spans = sorted((s for s in spans if s["e"] > s["s"]), key=lambda s: (s["s"], s["e"]))
    out: list[dict] = []
    cluster: list[dict] = []
    end = -1

    def flush() -> None:
        if not cluster:
            return
        top = max(LAYER.get(s["d"], 0) for s in cluster)
        best = sorted(
            (s for s in cluster if LAYER.get(s["d"], 0) == top),
            key=lambda s: (-s["p"], -(s["e"] - s["s"]), PRECEDENCE.index(s["t"]) if s["t"] in PRECEDENCE else 99),
        )[0]
        out.append({**best, "s": min(s["s"] for s in cluster), "e": max(s["e"] for s in cluster)})

    for s in spans:
        if cluster and s["s"] >= end:
            flush()
            cluster = []
        cluster.append(s)
        end = s["e"] if len(cluster) == 1 else max(end, s["e"])
    flush()
    return out


def score(out: Path) -> None:
    result: dict = {}
    for name, (file, _default, _n, _n_llm) in SETS.items():
        docs = {d["id"]: d for d in read(EVAL / "data" / f"{file}.jsonl")}
        base = {r["id"]: r for r in read(out / f"{name}_q8.jsonl") if "id" in r}
        cands: dict[str, dict[str, dict]] = {}
        for c in CANDIDATES:
            f = out / f"{name}_{c}.jsonl"
            if f.exists():
                cands[c] = {r["id"]: r for r in read(f) if "id" in r}
        for subset in ("ids", "llm.ids"):
            ids = [i for i in (out / f"{name}.{subset}").read_text().split() if i]
            avail = [c for c in cands if all(i in cands[c] for i in ids)]
            if subset == "ids":
                avail = [c for c in avail if c != "qwen3-4b"]
            systems: dict[str, callable] = {
                "rules only": lambda i: base[i]["rules"],
                "rules + DistilBERT (shipped)": lambda i: base[i]["merged"],
            }
            for c in avail:
                cand = lambda i, c=c: [{**s, "d": "model"} for s in cands[c][i]["spans"]]
                systems[f"rules + {c}"] = lambda i, cand=cand: merge(base[i]["rules"] + cand(i))
                systems[f"rules + DistilBERT + {c}"] = lambda i, cand=cand: merge(base[i]["merged"] + cand(i))
            # The desktop app itself: its own TypeScript merge over the rules, DistilBERT and the Rust
            # engine (eval/harness/desktop.eval.ts), not the emulation above.
            app_file = out / f"{name}_app.jsonl"
            if app_file.exists():
                app = {r["id"]: r for r in read(app_file) if "id" in r}
                if all(i in app for i in ids):
                    systems["desktop app (real pipeline)"] = lambda i, app=app: app[i]["merged"]
            key = f"{name} ({'all' if subset == 'ids' else 'LLM subset'}, {len(ids)} docs)"
            result[key] = {}
            for sysname, fn in systems.items():
                per_doc = [doc_counts(docs[i]["gold"], fn(i)) for i in ids]
                summ = summarize_with_ci(per_doc, n_boot=300, seed=7)
                by_type: dict[str, Counter] = {}
                for i in ids:
                    for t, c in type_counts(docs[i]["gold"], fn(i)).items():
                        by_type.setdefault(t, Counter()).update(c)
                ms = None
                for c in avail:
                    if sysname.endswith(f"+ {c}"):
                        ms = statistics.median(cands[c][i]["ms"] for i in ids)
                if sysname.endswith("(shipped)"):
                    ms = statistics.median(base[i]["ms"]["model"] for i in ids)
                result[key][sysname] = {
                    "char_recall": summ["char_recall"],
                    "char_precision": summ["char_precision"],
                    "entity_recall": summ["entity_recall"],
                    "entity_precision": summ["entity_precision"],
                    "entity_f1": summ["entity_f1"],
                    "char_recall_by_type": {t: round(c["chars_hit"] / c["chars"], 4) for t, c in sorted(by_type.items()) if c["chars"]},
                    "model_ms_median": ms,
                }
    (EVAL / "results" / "comparison_desktop.json").write_text(json.dumps(result, indent=2), encoding="utf-8")

    def v(x: dict | float) -> str:
        val = x["value"] if isinstance(x, dict) else x
        return f"{100 * val:5.1f}"

    for key, systems in result.items():
        print(f"\n## {key}")
        print(f"{'system':44s} {'chR':>6s} {'chP':>6s} {'entR':>6s} {'entP':>6s} {'F1':>6s} {'ms':>7s}")
        for s, m in systems.items():
            ms = f"{m['model_ms_median']:.0f}" if m["model_ms_median"] is not None else ""
            print(f"{s:44s} {v(m['char_recall']):>6s} {v(m['char_precision']):>6s} {v(m['entity_recall']):>6s} {v(m['entity_precision']):>6s} {v(m['entity_f1']):>6s} {ms:>7s}")


if __name__ == "__main__":
    {"sample": sample, "score": score}[sys.argv[1]](Path(sys.argv[2]))
