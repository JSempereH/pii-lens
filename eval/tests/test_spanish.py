import re

from pii_eval.spanish import KINDS, TYPE_OF, generate, nuss_control


def test_deterministic_and_covers_every_kind():
    a, b = generate(1, 80), generate(1, 80)
    assert [d.to_json() for d in a] == [d.to_json() for d in b]
    assert {d.id.split("-")[1] for d in a} == set(KINDS)
    assert {g["kind"] for d in generate(2, 400) for g in d.gold} == set(TYPE_OF)


def test_gold_spans_are_exact_and_no_slot_is_left():
    for d in generate(3, 200):
        assert not re.search(r"\{\w+\}", d.text)
        for x, y in zip(d.gold, d.gold[1:]):
            assert x["end"] <= y["start"]
        for g in d.gold:
            value = d.text[g["start"] : g["end"]]
            assert value and value == value.strip()


def test_laws_and_amounts_are_not_gold():
    for d in generate(4, 200):
        for m in re.finditer(r"Ley [\w ]*\d+/\d{4}|\d\.\d{3},\d{2} euros", d.text):
            assert not any(g["start"] < m.end() and m.start() < g["end"] for g in d.gold)


def test_social_security_control_digits():
    assert nuss_control(28, 12345678) == 40
