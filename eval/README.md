# Evaluation

Offline evaluation of PII Lens. It is separate from the web app and uses only the Python standard
library, so it is easy to audit and reproduce.

```bash
make eval-test    # unit tests (dataset, metrics, calibration theory, report)
make eval         # data -> real detectors -> metrics -> calibration -> docs/results.md
```

## How it works

1. `src/pii_eval/dataset.py` generates synthetic multilingual documents with gold spans, hard negatives
   (look-alike numbers), lowercase and uppercase variants and typos. Seeds: 101 (calibration), 202 (test).
2. `harness/run.eval.ts` runs the **real TypeScript detectors** of this repository over a dataset
   (`npx vitest run --config eval/vitest.config.ts`, driven by environment variables) and writes
   predictions and, for calibration, per-word model scores.
3. `src/pii_eval/run.py` computes metrics for each system (naive baseline, rules, model, rules plus
   model at int8, fp16 and fp32), with bootstrap intervals over documents.
4. `src/pii_eval/calibrate.py` runs split conformal calibration per entity type and casing group,
   evaluates it, validates the method over 500 random re-splits, and writes
   `src/core/ner/calibration.json` for the app.
5. `src/pii_eval/report.py` renders `docs/results.md` from the JSON and `analysis.md`.

Generated data and prediction files are not committed (`eval/data`, `eval/results/predictions_*`,
`eval/.model-cache`). `eval/results/results.json` and `calibration.json` are.

## Reading metrics

Character recall is the share of personal characters masked, which is what matters for masking: a half
found name still leaks the other half. Entity recall and precision count an entity found when a prediction
of the same type overlaps it. Strict F1 needs exact boundaries and type.

## Caveats

The data is synthetic and was written by the same author as the rules. The model was trained on news.
See the notice at the top of `docs/results.md`.
