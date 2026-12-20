# 0008 Threshold calibration and re-identification risk

Date: 2026-11-08
Status: accepted

## Context

The model layer has one knob, the decision threshold on P(entity). "Recall over precision" says it
should be low, but how low, and what does it buy? Separately, masked output can still re-identify
people, and the tool should say when it thinks so, without pretending to compute a probability.

## Decision: calibration

- **Method:** split conformal prediction, class-conditional (one threshold per type) and
  group-conditional (the group is the casing of the text, which is observable at run time). The score
  of a gold entity is the highest P(entity) among its words whose most likely type is the right one,
  so the model detects it exactly when the score reaches the threshold. With `n` calibration entities and
  `k = floor(alpha * (n + 1))`, the threshold is the `k`-th smallest score. For an exchangeable new entity,
  the miss rate is then at most `alpha` **on average over calibration draws**.
- **Code:** `eval/src/pii_eval/calibrate.py`. The thresholds are written to
  `src/core/ner/calibration.json`, which the app reads as data (`src/core/ner/profiles.ts`). Regenerating
  the file changes the app without code changes.
- **Profiles:** Balanced (0.5), High recall (alpha 0.5%) and Maximum recall (alpha 0.1%). A profile
  threshold is `min(conformal, 0.5)` and never below 0.005: a profile called "high recall" must never be
  less sensitive than the default, and lowering a threshold can only raise recall, so the guarantee is kept.
- **What we found** (details in `docs/results.md`):
  1. The first, ungrouped version collapsed: 13% of calibration entities were in lowercase or uppercase
     text, where the model scores them at about zero, so every target below 13% needed a threshold at the
     floor and the three profiles were identical. Conditioning on casing fixed the calibration, and
     showed the real finding: for lowercase text a guarantee is _unattainable_.
  2. On cased text the default is already near the ceiling. The "Maximum recall" profile gains at most
     0.24 points; the remaining misses are scored at about zero.
  3. The method is validated, not assumed: over 500 random re-splits the average miss rate equals the
     target. A single split lands within the target only 53 to 64% of the time, and our one fixed split
     for persons at 1% missed (1.8%), which the results page reports. The spread is large because the
     synthetic names are drawn from small lists.
  4. An earlier version of the harness rounded scores to five decimals. For a very confident model the
     quantile sits in a dense cluster near 1.0, where rounding breaks "score >= threshold". The harness
     now writes full precision, and a test pins the theory (coverage on exchangeable data, failure under
     shift).
- **Product consequence:** the app detects all-lowercase and all-uppercase text and shows a warning (and a
  risk reason) when the model is on. No setting is offered that pretends to fix it.

## Decision: re-identification risk

`src/core/risk.ts` is a checklist, not a probability. It reports **high** when a direct identifier was
ignored or a second scan of the final masked text still finds one, **medium** when direct identifiers keep
visible characters, when quasi-identifiers combine (date, place, organization), or when the text's casing
makes the model unreliable, and **low** otherwise. It states what was not checked (names while the model
is off). It never shows a number: a real estimate needs a population model, and k-anonymity cannot be
computed from one document.

## Consequences and limits

- The calibration says nothing about text unlike the synthetic data. The caveat is shown next to the
  sensitivity control.
- The risk checklist can under-warn: it knows only what the detectors found.
- "Low" does not mean safe. The panel says so.
