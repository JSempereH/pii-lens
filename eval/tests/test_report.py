from pii_eval.report import cell, pct, render, table

M = {"value": 0.9, "lo": 0.85, "hi": 0.95}
SUMMARY = {k: M for k in ("char_recall", "char_precision", "entity_recall", "entity_precision", "entity_f1", "strict_f1")}


def test_formatting_helpers():
    assert pct(0.1234) == "12.3%" and pct(float("nan")) == "n/a"
    assert cell(M) == "90.0% (85.0% to 95.0%)"
    assert table(["a", "b"], [["1", "2"]]).splitlines()[1] == "|---|---|"


def test_render_includes_the_honesty_notice_tables_and_analysis():
    results = {
        "dataset": {"seed": 1, "documents": 10, "gold_entities": 20},
        "systems": {"PII Lens rules": {"summary": SUMMARY, "by_type": {"EMAIL": {"n": 5, "recall_typed": 1.0, "recall_any_type": 1.0, "char_recall": 1.0}}}},
        "latency": {},
    }
    md = render(results, None, "## Analysis\nHello")
    assert "Read this before the numbers" in md
    assert "synthetic" in md and "| PII Lens rules |" in md and "Hello" in md
    assert "EMAIL" in md
