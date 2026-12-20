import math

from pii_eval.baselines import capitalized_names, naive_all, naive_regex
from pii_eval.metrics import bootstrap, doc_counts, summarize, summarize_with_ci, type_counts

G = [{"start": 0, "end": 5, "type": "PERSON"}, {"start": 10, "end": 20, "type": "EMAIL"}]


def test_perfect_prediction():
    s = summarize([doc_counts(G, [{"s": 0, "e": 5, "t": "PERSON"}, {"s": 10, "e": 20, "t": "EMAIL"}])])
    assert s["char_recall"] == 1 and s["char_precision"] == 1 and s["strict_f1"] == 1


def test_partial_boundary_counts_for_overlap_but_not_strict():
    s = summarize([doc_counts(G, [{"s": 0, "e": 3, "t": "PERSON"}])])
    assert s["entity_recall"] == 0.5
    assert s["entity_precision"] == 1
    assert s["strict_f1"] == 0
    assert math.isclose(s["char_recall"], 3 / 15)


def test_wrong_type_is_a_miss_for_typed_recall_but_found_for_any_type():
    s = summarize([doc_counts(G, [{"s": 0, "e": 5, "t": "ORG"}])])
    assert s["entity_recall"] == 0
    assert s["any_type_recall"] == 0.5
    assert s["char_recall"] == 5 / 15


def test_false_positives_lower_precision_but_not_recall():
    s = summarize([doc_counts(G, [{"s": 0, "e": 5, "t": "PERSON"}, {"s": 30, "e": 40, "t": "PHONE"}])])
    assert s["entity_precision"] == 0.5
    assert s["entity_recall"] == 0.5


def test_empty_cases_give_nan_not_zero_division():
    s = summarize([doc_counts([], [])])
    assert math.isnan(s["char_recall"]) and math.isnan(s["entity_f1"])


def test_type_counts_report_character_coverage_per_type():
    t = type_counts(G, [{"s": 10, "e": 15, "t": "EMAIL"}])
    assert t["EMAIL"]["n"] == 1 and t["EMAIL"]["chars_hit"] == 5 and t["PERSON"]["hit_any"] == 0


def test_bootstrap_is_deterministic_and_contains_the_point_estimate():
    per_doc = [doc_counts(G, [{"s": 0, "e": 5, "t": "PERSON"}] if i % 3 else []) for i in range(60)]
    point = summarize(per_doc)["entity_recall"]
    a = bootstrap(per_doc, lambda s: summarize(s)["entity_recall"], n_boot=300, seed=1)
    b = bootstrap(per_doc, lambda s: summarize(s)["entity_recall"], n_boot=300, seed=1)
    assert a == b and a[0] <= point <= a[1] and a[0] < a[1]


def test_more_data_gives_a_narrower_interval():
    def width(n):
        per_doc = [doc_counts(G, [{"s": 0, "e": 5, "t": "PERSON"}] if i % 2 else []) for i in range(n)]
        lo, hi = bootstrap(per_doc, lambda s: summarize(s)["entity_recall"], n_boot=300, seed=2)
        return hi - lo

    assert width(400) < width(40)


def test_summarize_with_ci_shape():
    out = summarize_with_ci([doc_counts(G, [{"s": 0, "e": 5, "t": "PERSON"}])] * 10, n_boot=50)
    assert set(out["char_recall"]) == {"value", "lo", "hi"}


def test_naive_baselines_behave_as_documented():
    text = "Mail ana.ruiz@example.org, call +34 612 345 678 or visit https://example.org/x. Order 612345678 and Ana Ruiz."
    types = [s["t"] for s in naive_regex(text)]
    assert "EMAIL" in types and "URL" in types
    # No checksum, so a 9-digit order number is a phone.
    assert any(text[s["s"] : s["e"]] == "612345678" and s["t"] == "PHONE" for s in naive_regex(text))
    assert text[capitalized_names(text)[0]["s"] : capitalized_names(text)[0]["e"]] == "Ana Ruiz"
    assert naive_all(text) == sorted(naive_all(text), key=lambda s: s["s"])
