import random

from pii_eval.calibrate import FLOOR, calibrate, conformal_threshold, coverage_check, entity_score, usable


def test_threshold_is_the_floor_alpha_n_plus_1_th_smallest():
    scores = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]  # n = 9, so alpha 0.2 gives k = floor(2.0) = 2
    assert conformal_threshold(scores, 0.2) == 0.2
    assert conformal_threshold(scores, 0.3) == 0.3
    assert conformal_threshold(scores, 0.05) == 0.0  # k = 0: nothing can be certified, flag everything


def test_threshold_does_not_depend_on_input_order():
    s = [random.Random(1).random() for _ in range(50)]
    assert conformal_threshold(s, 0.1) == conformal_threshold(sorted(s, reverse=True), 0.1)


def test_marginal_coverage_holds_on_exchangeable_data():
    """The guarantee itself: with fresh draws from the same distribution, miss rate <= alpha."""
    rng = random.Random(42)
    alpha, n, trials, misses, total = 0.1, 200, 300, 0, 0
    draw = lambda: rng.betavariate(2, 1)  # noqa: E731  scores skewed high, like a decent model
    for _ in range(trials):
        tau = conformal_threshold([draw() for _ in range(n)], alpha)
        for _ in range(20):
            total += 1
            misses += draw() < tau
    assert misses / total <= alpha + 0.01  # average over many calibration sets


def test_guarantee_is_broken_by_distribution_shift():
    """Calibrate on easy data, test on harder data: the miss rate exceeds alpha."""
    rng = random.Random(7)
    tau = conformal_threshold([rng.betavariate(5, 1) for _ in range(500)], 0.05)
    shifted = [rng.betavariate(1.5, 1) for _ in range(5000)]
    assert sum(s < tau for s in shifted) / len(shifted) > 0.05 * 3


def test_entity_score_uses_only_words_of_the_right_type():
    words = [[0, 4, 0.9, "ORG"], [5, 9, 0.6, "PER"], [20, 25, 0.99, "PER"]]
    assert entity_score(words, 0, 10, "PER") == 0.6
    assert entity_score(words, 0, 10, "LOC") == 0.0
    assert entity_score(words, 12, 18, "PER") == 0.0


def test_calibrate_maps_gold_types_and_ignores_street_addresses():
    docs = [
        {"id": "a", "case": "orig", "gold": [{"start": 0, "end": 4, "type": "PERSON", "kind": "person"}, {"start": 5, "end": 9, "type": "ADDRESS", "kind": "street"}, {"start": 10, "end": 14, "type": "ADDRESS", "kind": "place"}]},
    ]
    preds = {"a": {"words": [[0, 4, 0.9, "PER"], [10, 14, 0.7, "LOC"]]}}
    out = calibrate(docs, preds)
    assert out["PER"]["cased"]["n"] == 1 and out["LOC"]["cased"]["n"] == 1 and out["ORG"]["cased"]["n"] == 0


def test_calibration_is_per_casing_group():
    gold = [{"start": 0, "end": 4, "type": "PERSON", "kind": "person"}]
    docs = [{"id": "a", "case": "orig", "gold": gold}, {"id": "b", "case": "lower", "gold": gold}]
    preds = {"a": {"words": [[0, 4, 0.99, "PER"]]}, "b": {"words": [[0, 4, 0.0, "O"]]}}
    out = calibrate(docs, preds)
    assert out["PER"]["cased"]["share_with_zero_score"] == 0.0
    assert out["PER"]["lowercase"]["share_with_zero_score"] == 1.0  # nothing certifiable for lowercase text
    assert out["PER"]["uppercase"]["n"] == 0


def test_usable_is_clamped_between_the_floor_and_the_default():
    assert usable(0.0) == FLOOR and usable(0.4) == 0.4
    assert usable(0.9998) == 0.5  # a "high recall" profile is never less sensitive than the default


def test_coverage_check_confirms_the_guarantee_on_exchangeable_documents():
    rng = random.Random(3)
    pool = [{"PER": [rng.betavariate(2, 1) for _ in range(3)], "ORG": [], "LOC": []} for _ in range(400)]
    r = coverage_check(pool, "PER", 0.1, repeats=200)
    assert r["mean_miss"] <= 0.1 + 0.01
    assert r["p05"] <= r["mean_miss"] <= r["p95"]


def test_coverage_check_shows_wide_spread_when_entities_are_clustered_in_few_documents():
    """Few distinct 'hard' documents: a single split is a lottery even though the average is fine."""
    rng = random.Random(4)
    pool = [{"PER": [0.0] * 5 if i < 6 else [0.9] * 5, "ORG": [], "LOC": []} for i in range(120)]
    rng.shuffle(pool)
    r = coverage_check(pool, "PER", 0.05, repeats=300)
    assert r["p95"] - r["p05"] > 0.02
