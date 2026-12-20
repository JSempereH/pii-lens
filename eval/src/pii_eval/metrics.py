"""Span metrics for PII detection, with bootstrap confidence intervals.

Three views, because they answer different questions:

* character recall / precision: of the personal characters, how many end up masked, and
  of the masked characters, how many were personal. Recall here is the number that
  matters for a masking tool (a half-found name still leaks the other half).
* entity overlap (typed): an entity counts as found if a predicted span of the SAME type
  overlaps it by at least one character. Forgiving about boundaries.
* entity strict: exact boundaries and type, the usual NER number.

Confidence intervals resample whole documents (the unit of independence), not entities.
"""

from __future__ import annotations

import random
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence

Span = Mapping[str, object]  # keys: start/end/type for gold, s/e/t for predictions


def _norm(span: Span) -> tuple[int, int, str]:
    if "start" in span:
        return int(span["start"]), int(span["end"]), str(span["type"])  # type: ignore[arg-type]
    return int(span["s"]), int(span["e"]), str(span["t"])  # type: ignore[arg-type]


def _chars(spans: Iterable[tuple[int, int, str]]) -> set[int]:
    out: set[int] = set()
    for s, e, _ in spans:
        out.update(range(s, e))
    return out


def _overlap(a: tuple[int, int, str], b: tuple[int, int, str]) -> bool:
    return a[0] < b[1] and b[0] < a[1]


def doc_counts(gold: Sequence[Span], preds: Sequence[Span]) -> Counter[str]:
    g = [_norm(x) for x in gold]
    p = [_norm(x) for x in preds]
    c: Counter[str] = Counter()
    c["g_ent"] = len(g)
    c["p_ent"] = len(p)
    for ge in g:
        if any(_overlap(ge, pe) and ge[2] == pe[2] for pe in p):
            c["g_hit_typed"] += 1
        if any(_overlap(ge, pe) for pe in p):
            c["g_hit_any"] += 1
        if any(ge == pe for pe in p):
            c["g_hit_strict"] += 1
    for pe in p:
        if any(_overlap(ge, pe) and ge[2] == pe[2] for ge in g):
            c["p_tp_typed"] += 1
        if any(ge == pe for ge in g):
            c["p_tp_strict"] += 1
    gc, pc = _chars(g), _chars(p)
    c["g_chars"] = len(gc)
    c["p_chars"] = len(pc)
    c["chars_hit"] = len(gc & pc)
    return c


def type_counts(gold: Sequence[Span], preds: Sequence[Span]) -> dict[str, Counter[str]]:
    """Per gold type: entities, typed hits, any-type hits, and character coverage."""
    g = [_norm(x) for x in gold]
    p = [_norm(x) for x in preds]
    pc = _chars(p)
    out: dict[str, Counter[str]] = defaultdict(Counter)
    for ge in g:
        c = out[ge[2]]
        c["n"] += 1
        if any(_overlap(ge, pe) and ge[2] == pe[2] for pe in p):
            c["hit_typed"] += 1
        if any(_overlap(ge, pe) for pe in p):
            c["hit_any"] += 1
        chars = set(range(ge[0], ge[1]))
        c["chars"] += len(chars)
        c["chars_hit"] += len(chars & pc)
    return out


def _ratio(a: float, b: float) -> float:
    return a / b if b else float("nan")


def _f1(p: float, r: float) -> float:
    if p != p or r != r:  # undefined inputs stay undefined
        return float("nan")
    return 2 * p * r / (p + r) if (p + r) else 0.0


def summarize(counts: Iterable[Mapping[str, int]]) -> dict[str, float]:
    t: Counter[str] = Counter()
    for c in counts:
        t.update(c)
    rec_t = _ratio(t["g_hit_typed"], t["g_ent"])
    prec_t = _ratio(t["p_tp_typed"], t["p_ent"])
    rec_s = _ratio(t["g_hit_strict"], t["g_ent"])
    prec_s = _ratio(t["p_tp_strict"], t["p_ent"])
    return {
        "char_recall": _ratio(t["chars_hit"], t["g_chars"]),
        "char_precision": _ratio(t["chars_hit"], t["p_chars"]),
        "entity_recall": rec_t,
        "entity_precision": prec_t,
        "entity_f1": _f1(prec_t, rec_t),
        "strict_f1": _f1(prec_s, rec_s),
        "any_type_recall": _ratio(t["g_hit_any"], t["g_ent"]),
        "gold_entities": float(t["g_ent"]),
        "predicted_entities": float(t["p_ent"]),
    }


def bootstrap(
    per_doc: Sequence[Mapping[str, int]],
    metric: Callable[[Sequence[Mapping[str, int]]], float],
    n_boot: int = 1000,
    seed: int = 0,
    alpha: float = 0.05,
) -> tuple[float, float]:
    """Percentile bootstrap interval, resampling documents."""
    rng = random.Random(seed)
    n = len(per_doc)
    if n == 0:
        return (float("nan"), float("nan"))
    values: list[float] = []
    for _ in range(n_boot):
        sample = [per_doc[rng.randrange(n)] for _ in range(n)]
        v = metric(sample)
        if v == v:
            values.append(v)
    if not values:
        return (float("nan"), float("nan"))
    values.sort()
    lo = values[int((alpha / 2) * len(values))]
    hi = values[min(len(values) - 1, int((1 - alpha / 2) * len(values)))]
    return (lo, hi)


METRICS = ("char_recall", "char_precision", "entity_recall", "entity_precision", "entity_f1", "strict_f1")


def summarize_with_ci(per_doc: Sequence[Mapping[str, int]], n_boot: int = 1000, seed: int = 0) -> dict[str, dict[str, float]]:
    point = summarize(per_doc)
    out: dict[str, dict[str, float]] = {}
    for name in METRICS:
        lo, hi = bootstrap(per_doc, lambda s, n=name: summarize(s)[n], n_boot=n_boot, seed=seed)
        out[name] = {"value": point[name], "lo": lo, "hi": hi}
    out["_counts"] = {"gold_entities": point["gold_entities"], "predicted_entities": point["predicted_entities"]}
    return out
