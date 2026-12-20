import hashlib
import re

from pii_eval.dataset import LANGS, generate, make_card, make_dni, make_iban, make_nie, luhn_digit, DNI_LETTERS
import random


def digest(docs):
    return hashlib.sha256("\n".join(d.to_json() for d in docs).encode()).hexdigest()


def test_deterministic_for_a_seed_and_different_across_seeds():
    assert digest(generate(1, 50)) == digest(generate(1, 50))
    assert digest(generate(1, 50)) != digest(generate(2, 50))


def test_gold_offsets_point_at_the_values_and_never_overlap():
    for d in generate(3, 300):
        spans = sorted(d.gold, key=lambda g: g["start"])
        for g in spans:
            assert 0 <= g["start"] < g["end"] <= len(d.text)
            assert d.text[g["start"] : g["end"]].strip() == d.text[g["start"] : g["end"]]
        for a, b in zip(spans, spans[1:]):
            assert a["end"] <= b["start"]


def test_covers_all_languages_types_and_case_variants():
    docs = generate(4, 600)
    assert {d.lang for d in docs} == set(LANGS)
    assert {d.case for d in docs} == {"orig", "lower", "upper"}
    types = {g["type"] for d in docs for g in d.gold}
    assert {"PERSON", "ORG", "ADDRESS", "EMAIL", "PHONE", "IBAN", "CREDIT_CARD", "ID_NUMBER", "IP", "URL", "DATE"} <= types


def test_generated_identifiers_pass_their_real_checksums():
    rng = random.Random(5)
    for country in ("ES", "DE", "FR", "GB"):
        iban = make_iban(rng, country)
        rearranged = iban[4:] + iban[:4]
        numeric = "".join(str(ord(c) - 55) if c.isalpha() else c for c in rearranged)
        assert int(numeric) % 97 == 1
    for _ in range(50):
        card = re.sub(r"\D", "", make_card(rng))
        assert luhn_digit(card[:-1]) == card[-1]
        dni = make_dni(rng)
        assert dni[-1] == DNI_LETTERS[int(dni[:-1]) % 23]
        nie = make_nie(rng)
        assert nie[0] in "XYZ" and nie[-1].isalpha()


def test_contains_hard_negatives_that_are_not_gold():
    docs = generate(6, 400)
    negatives = 0
    for d in docs:
        gold_chars = {i for g in d.gold for i in range(g["start"], g["end"])}
        for m in re.finditer(r"\b(?:INV-\d{4}-\d{6}|SKU-\d{5}-[A-H])\b", d.text, flags=re.I):
            negatives += 1
            assert not any(i in gold_chars for i in range(m.start(), m.end()))
    assert negatives > 20


def test_no_real_looking_email_domains():
    for d in generate(7, 200):
        for g in d.gold:
            if g["type"] == "EMAIL":
                assert re.search(r"@(example\.(org|com|net)|mail\.test|corp\.example\.net|firma\.example\.de)$", d.text[g["start"] : g["end"]], re.I)
