# Comparison with Microsoft Presidio

A first, limited comparison on the same synthetic test split as the main evaluation.
Presidio is run with its default configuration and the large spaCy model of each language.
It is **not** part of PII Lens: it is an optional, offline experiment with its own heavy
dependencies (`presidio-analyzer`, `spacy`, the `*_core_*_lg` models).

```
python -m venv .venv && .venv/bin/pip install presidio-analyzer spacy
.venv/bin/python -m spacy download en_core_web_lg es_core_news_lg fr_core_news_lg
.venv/bin/python -I comparison/run_presidio.py data/test.jsonl results/predictions_presidio.jsonl
.venv/bin/python -I comparison/score.py        # writes results/comparison_presidio.json
```

> The PII Lens rows below were measured before recasing was made sentence by sentence (ADR 0009,
> update). On the test split that moved the overall figures by less than 0.5 points (character recall
> 97.5% to 97.4%, precision 98.2% to 97.8%). The Presidio rows are unchanged.

## Result (English, Spanish, French: 1,144 documents, 11,769 gold entities)

Test split (seed 202). "Before" is the first run of this comparison, before recasing, French rules,
context words and the recalibration (ADR 0009). "After" is the current code.

| System                         | Char recall | Char precision | Entity recall | Entity precision | Entity F1 |
| ------------------------------ | ----------- | -------------- | ------------- | ---------------- | --------- |
| Presidio 2.2.366, default      | 84.8%       | 94.8%          | 86.6%         | 77.1%            | 81.6%     |
| PII Lens before, rules + model | 89.3%       | 98.3%          | 88.7%         | 96.2%            | 92.3%     |
| PII Lens after, rules only     | 57.9%       | 97.6%          | 49.4%         | 95.3%            | 65.0%     |
| PII Lens after, rules + model  | 97.2%       | 98.1%          | 99.1%         | 96.3%            | 97.7%     |

Character recall by casing of the text:

| System          | Original case | Lowercase | Uppercase |
| --------------- | ------------- | --------- | --------- |
| Presidio        | 85.8%         | 81.8%     | 71.5%     |
| PII Lens before | 95.0%         | 56.5%     | 61.7%     |
| PII Lens after  | 98.0%         | 93.4%     | 92.0%     |

Typed entity recall by type, Presidio against PII Lens after:

| Type        | Presidio | PII Lens |
| ----------- | -------- | -------- |
| CREDIT_CARD | 66.2%    | 100%     |
| IBAN        | 65.6%    | 99.2%    |
| EMAIL       | 81.8%    | 100%     |
| DATE        | 70.6%    | 98.4%    |
| PHONE       | 78.2%    | 100%     |
| PERSON      | 92.5%    | 99.4%    |
| ORG         | 86.4%    | 97.7%    |

## A cleaner check: a fresh split generated after the changes

The test split was used to notice the French gap (it was then confirmed on the calibration split), so it
is no longer a pure holdout for that change. A new split, seed 303 (`holdout.py`), was generated only
after the changes. `score_holdout.py` writes `results/holdout.json`.

| System (1,114 documents without German) | Char recall | Char precision | Lowercase | Uppercase |
| --------------------------------------- | ----------- | -------------- | --------- | --------- |
| Presidio, default                       | 84.6%       | 94.6%          | 82.7%     | 70.2%     |
| PII Lens, recasing off                  | 92.7%       | 98.3%          | 59.5%     | 67.7%     |
| PII Lens, recasing on                   | 97.3%       | 98.1%          | 92.9%     | 93.9%     |

All 1,500 documents, PII Lens only: recasing off 92.9%, recasing on 97.5% character recall.
Both holdout rows include the French rules and context words, so the recasing rows isolate recasing only.

## What this does and does not show

- PII Lens is ahead on every type here, including names, and on text of every casing. On this data
  recasing closed the weakness the first comparison found. It is still 4 to 6 points behind on
  lowercase and uppercase text compared with normal text.
- **The data is mine.** The generator was written together with PII Lens, so its formats match what
  PII Lens targets. Context rules such as `id.keyword` were tested on phrases from the same generator.
  Read the gap as an upper bound, not as expected accuracy on real documents.
- **The lowercase and uppercase text is synthetic.** It is normal text, lowercased or uppercased. Real
  lowercase text (chat, transcripts) is messier, so the recasing gain there is unmeasured.
- **Presidio is not tuned.** No custom recognizers, no context words, default thresholds. A user would
  normally configure it. Its labels are mapped to this project's label set (`LOCATION` to `ADDRESS`,
  `ORGANIZATION` to `ORG`, other identifiers to `ID_NUMBER`), and that mapping is a judgement call.
- **German is missing from the Presidio rows.** The German spaCy model could not be downloaded (GitHub
  returned a 504), so German documents were skipped for it.
- The models differ in size (spaCy large models against a quantized DistilBERT), and no latency was
  compared (Presidio runs on a server, PII Lens in a browser).
- Two synthetic datasets. No independent, licensed real-data test set.

Raw predictions: `results/predictions_*presidio*.jsonl`. Scores: `results/comparison_presidio.json` and
`results/holdout.json`.

## Smaller models, and rules first (November 2026)

Two questions from `docs/similar-tools.md`: could a much smaller multilingual model replace the current
DistilBERT (138 MB download), and should the rules run first so the model never sees validated values?
Same test split (seed 202), 1,500 documents in English, Spanish, French and German, 15,421 gold entities.
Everything is run through `eval/harness/models.eval.ts`, which uses the same rules, windowing and decoding
as the app. Scores: `eval/comparison/score_models.py`, results in `results/comparison_models.json`.

```bash
# Model files go in their own directories (not committed). Pinned revisions used here:
#   nationaldesignstudio/rampart       b1993e4e68b082835b80ffc65acc03325ea2e501  (CC BY 4.0)
#   newmean-ai/pii-small               4c5509a91e948b2b93ac74ecbf9b0ef1fb1f021a  (Apache-2.0)
EVAL_INPUT=eval/data/test.jsonl EVAL_OUTPUT=out/newmean_0.jsonl EVAL_MODEL=newmean \
  EVAL_MODEL_DIR=/path/to/newmean EVAL_PREMASK=0 \
  npx vitest run --config eval/vitest.config.ts eval/harness/models.eval.ts
python -I eval/comparison/score_models.py out
```

Rules plus model, character recall (share of personal characters masked), by system:

| System                              | Download | Char recall | Char precision | Entity recall | Entity precision | Model ms/doc |
| ----------------------------------- | -------- | ----------- | -------------- | ------------- | ---------------- | ------------ |
| DistilBERT (current)                | 138 MB   | 97.4%       | 97.8%          | 99.3%         | 95.9%            | 46.5         |
| newmean-pii-small                   | 7.1 MB   | 87.9%       | 95.5%          | 78.5%         | 90.3%            | 21.3         |
| newmean-pii-small, Title Case input | 7.1 MB   | 89.6%       | 90.8%          | not scored    | not scored       | not timed    |
| Rampart                             | 14.7 MB  | 82.8%       | 94.8%          | 79.0%         | 88.7%            | 23.1         |

Typed entity recall of the person type, the one that is comparable across models: DistilBERT 99.6%,
Rampart 93.3%, newmean 89.4%. By casing (character recall): DistilBERT 98.1% original, 93.8% lowercase,
92.6% uppercase; newmean 91.6%, 68.9% and 63.3% (84.9% and 82.0% with Title Case input); Rampart about
83% in all three.

**Result: the current model stays.** Neither small model came close on these data, and the gap is not a
small-sample effect (1,500 documents). Reading the numbers fairly:

- **Different label definitions.** Our data counts city and country names as `ADDRESS` and organizations
  and dates as entities. Rampart has no organization or date label, and newmean's `ADDRESS` means a postal
  address and its `DATE_OF_BIRTH` is narrower than our `DATE`. Their low organization (25% and 67%) and
  address (66% and 34%) recall is partly a definition mismatch, not only weakness. The person type has no
  such mismatch, and the gap is there too.
- **Their strengths are not tested here.** Both vendors report good results on their own test sets and on
  forms, chats and tables. We do not repeat or dispute that; those claims are theirs and are not verified
  by this run. Their cited numbers measure something else (a different data distribution and definitions).
- **Settings.** Rampart and newmean ran with their default threshold of 0.5 and without our calibration,
  which was done for DistilBERT only. Rampart expects lowercased input and accent folding, which its
  tokenizer does; its own rules layer for cards and national numbers was not used (ours was).
- **Speed** is native onnxruntime in Node on this machine, not a browser, and says little about WASM.

### Rules first

Replace each validated rule hit (score 0.9 or more) with a neutral word before the model reads the text,
then map the model's spans back. The idea comes from Rampart's pre-masking.

| DistilBERT, rules plus model | Char recall | Lowercase | Uppercase | Entity precision | Model ms/doc |
| ---------------------------- | ----------- | --------- | --------- | ---------------- | ------------ |
| Model sees everything        | 97.4%       | 93.8%     | 92.6%     | 95.9%            | 46.5         |
| Rules first                  | 97.1%       | 92.2%     | 89.8%     | 96.6%            | 36.9         |

It is 21% faster and 0.7 points more precise, and loses 0.3 points of recall overall and 1.6 and 2.8
points on lowercase and uppercase text. The project puts recall before precision, so **it is not
adopted**. We did not investigate why recall drops on lowercase and uppercase text; the placeholder is
one plausible factor and no more than that.

Raw predictions are not committed (like the other prediction files).

## Larger models for a desktop app (December 2026)

Question: would a model too big for the browser find clearly more personal data? This is step 1 of
deciding whether a desktop version is worth building, so nothing in the app changed. Every model runs
on CPU on an ordinary laptop (Intel i7-8650U, 4 cores, 16 GB, no GPU) through
`desktop_models.py`. Scoring is in `score_desktop.py`: a candidate's spans are joined with the rules and
DistilBERT the way the app joins layers (ADR 0004). The baseline was regenerated with the current
code.

```bash
# Separate environment, not part of the project: torch (CPU), transformers, gliner, gliner2,
# llama-cpp-python, tiktoken, sentencepiece. Models go in eval/.model-cache/desktop (git-ignored).
python -I eval/comparison/score_desktop.py sample eval/out/desktop
# baseline: run.eval.ts with EVAL_DTYPE=q8 on each set, written as eval/out/desktop/<set>_q8.jsonl
python -I eval/comparison/desktop_models.py <candidate> eval/.model-cache/desktop \
  eval/data/<set file>.jsonl eval/out/desktop/<set>.ids eval/out/desktop/<set>_<candidate>.jsonl
python -I eval/comparison/score_desktop.py score eval/out/desktop   # results/comparison_desktop.json
```

Candidates (pinned revisions in `desktop_models.py` and below), all Apache-2.0:

| Key                | Model and revision                                                | Size   | Trained on our test data?                              |
| ------------------ | ----------------------------------------------------------------- | ------ | ------------------------------------------------------ |
| `gliner-multi-pii` | `urchade/gliner_multi_pii-v1` @ 1fcf13e                           | 1.1 GB | No (Mistral-generated synthetic set)                   |
| `gliner-pii-large` | `knowledgator/gliner-pii-large-v1.0` @ f847f54                    | 1.7 GB | Not stated                                             |
| `gliner2-pii`      | `fastino/gliner2-privacy-filter-PII-multi` @ bb79244              | 1.2 GB | No (own synthetic corpus)                              |
| `bardsai-v3`       | `bardsai/eu-pii-anonimization-multilang-v3` @ 091984b             | 1.2 GB | **Yes: Nemotron-PII and Gretel.** Also ai4privacy data |
| `qwen3-4b`         | Qwen3-4B-Instruct-2507, `unsloth/...-GGUF` Q4_K_M @ a06e946 (LLM) | 2.5 GB | Unknown (general LLM, asked with a prompt)             |

`nvidia/gliner-PII` was left out: it is trained on Nemotron-PII and its license is not Apache.

Samples, the same documents for every system: 150 fresh Nemotron-PII and 150 fresh Gretel documents
(seed 777, not in the default sample), 50 MultiGraSCCo letters (German, English, French) and 150
documents of our own holdout split (seed 303). The LLM ran on a subset (30, 30, 10, 30) because it is
slow. Character recall with 95 % bootstrap intervals; character precision; median model time per
document.

| Rules + DistilBERT + ... | Nemotron-PII                 | Gretel                     | MultiGraSCCo                    | Own holdout                 |
| ------------------------ | ---------------------------- | -------------------------- | ------------------------------- | --------------------------- |
| nothing (shipped)        | 92.3 [89.7, 94.9] P 77.1     | 88.6 [86.1, 91.3] P 82.3   | 86.2 [83.2, 89.3] P 83.0        | 97.2 [96.7, 97.7] P 98.0    |
| `gliner-multi-pii`       | 99.6 [99.2, 100] P 60.6      | 99.3 [98.8, 99.8] P 71.2   | 95.9 [94.6, 97.2] P 61.7        | 100.0 [99.9, 100] P 98.1    |
| `gliner-pii-large`       | 98.0 [96.8, 98.9] P 68.3     | 99.3 [98.9, 99.7] P 71.0   | 92.5 [90.4, 94.7] P 66.7        | 98.6 [98.2, 99.0] P 95.4    |
| `gliner2-pii`            | 99.2 [98.3, 99.8] P 67.8     | 97.8 [96.9, 98.8] P 68.6   | 92.0 [89.5, 94.6] P 78.7        | 99.2 [98.8, 99.5] P 96.3    |
| `bardsai-v3`             | (99.5, trained on it)        | (99.9, trained on it)      | 92.7 [90.3, 94.7] P 79.4        | 99.8 [99.7, 99.9] P 95.6    |
| Model time, ms/doc       | 113 / 665 / 1694 / 714 / 327 | 37 / 312 / 999 / 400 / 134 | 691 / 3845 / 9853 / 4331 / 2645 | 79 / 453 / 1294 / 506 / 237 |

(Model times in the last row are in the row order above.) On the LLM subsets, rules + DistilBERT +
`qwen3-4b` reached 97.4, 98.0, 95.7 and 99.7 % character recall at a precision of 60.4, 69.1, 35.3 and
95.1 %, against 99.5, 99.5, 95.8 and 100.0 % for `gliner-multi-pii` on the same documents. The LLM
took a median of 30 to 66 seconds per short document and 5.4 minutes per clinical letter.

Where the gain comes from (character recall, rules + DistilBERT, then with `gliner-multi-pii` added):
street addresses 72.5 to 97.5 % (Nemotron-PII) and 73.5 to 98.8 % (Gretel), identity numbers 78.0 to
100 % and 83.0 to 97.8 %, person names 88.2 to 98.6 % and 92.8 to 99.2 %, MultiGraSCCo places 83.1 to
96.5 %.

**Result.** A model of about 1 GB trained for private data closes most of what the shipped model misses
(addresses, identity numbers, the rest of the names): 7 to 11 points of character recall on the three
independent sets. The cost is precision, 11 to 21 points of character precision on the independent
sets, so more suggestions to reject in review. A quick check of `gliner-multi-pii` did not mark "PhD
thesis" (the false positive that removed Rampart) but did mark "committee" as an organization and "El
paciente" as a person. A local 4B LLM is not worth it on this hardware: it is 50 to 100 times slower
than the GLiNER models and finds less.

Caveats:

- Small samples (50 to 150 documents per set, 10 to 30 for the LLM): the intervals above are the
  honest size of the uncertainty. The data are synthetic, like every set here.
- Precision against these gold sets understates a model that also marks things the gold set does not
  count (usernames, job titles, countries in some sets). It is still what the user would have to review.
- Every candidate ran with its model card's threshold and our label mapping (in `desktop_models.py`), no
  calibration. GLiNER models were asked for our types in plain words. bardsai used the decoding script
  from its repository (read before use).
- Times are fp32 PyTorch on CPU against quantized ONNX for DistilBERT, so they overstate the gap; an
  int8 ONNX export of a GLiNER model would be faster. A GPU would change the LLM figures most.
- Spanish is only in our own holdout split, which these models were not tuned to and DistilBERT was
  calibrated on.

### Can the best candidate run in the browser?

`gliner-multi-pii` was exported to ONNX and quantized with `quantize_gliner.py`. GLiNER's own int8
export, and per-channel int8, break the model (scores fall from about 1.0 to 0.3 to 0.6 and most
entities are lost). Weight-only quantization works: the embedding table as int8, every other weight
matrix block-wise.

| Rules + DistilBERT + ...     | File   | Nemotron-PII | MultiGraSCCo | Gretel      | Own holdout  |
| ---------------------------- | ------ | ------------ | ------------ | ----------- | ------------ |
| `gliner-multi-pii` (PyTorch) | 1.1 GB | 99.6 P 60.6  | 95.9 P 61.7  | 99.3 P 71.2 | 100.0 P 98.1 |
| 8-bit weights (`-q8`)        | 366 MB | 99.7 P 60.7  | 95.9 P 61.8  | not run     | not run      |
| 4-bit weights (`-q4`)        | 318 MB | 99.5 P 64.6  | 93.3 P 69.1  | 98.8 P 74.6 | 100.0 P 98.1 |

The 8-bit file gives the original's results; 4 bits loses recall on the clinical letters. On the same
input (1,000 characters of a Nemotron-PII document, 365 tokens, 19 labels), onnxruntime-web in Node
(`node_modules/onnxruntime-web`, WebAssembly, one thread, as the app runs) matches the Python output
to within 0.0006, and takes **6.4 to 6.8 s per 1,000 characters** for every variant (fp32, 8-bit,
4-bit: the time is compute, not weight size), with a peak of about 2.3 GB of memory for the 8-bit
file. Natively, multi-threaded onnxruntime takes about 0.6 to 0.8 s for the same work on this laptop.

So it would fit in the browser (366 MB, after the 138 MB of DistilBERT or instead of it), but it is
about five times slower than the shipped model there: about 6.5 s per 1,000 characters, against
3.3 s for the first analysis of 2,208 characters today (`docs/performance.md`). WebGPU and
multi-threaded WebAssembly were not tried: multi-threading needs cross-origin isolation headers that
static hosting cannot set, and the WebGPU path is unmeasured.

### The desktop app, measured end to end

The figures above combine the candidate with the shipped layers in Python (`merge()` in
`score_desktop.py`). The app does it differently in detail: its own TypeScript merge, its label map
(`src/core/ner/extended.ts`), and the Rust engine instead of the Python package. So the app itself was
run on the same documents: `desktop/gliner/examples/run_jsonl.rs` (the engine) wrote its entities,
and `eval/harness/desktop.eval.ts` passed them, the current rules and the DistilBERT spans through the
app's `ExtendedDetector` and `mergeSpans`, as the app does with the default (balanced) profile. The
harness also rebuilds the browser app's result from the current code and checks it against the
baseline, so a stale baseline fails instead of being scored; all 500 documents matched.

Character recall and precision (P), with entity F1, on the full samples:

| System                            | Nemotron-PII (150)  | MultiGraSCCo (50)   | Gretel (150)        | Own holdout (150)    |
| --------------------------------- | ------------------- | ------------------- | ------------------- | -------------------- |
| Browser app: rules + DistilBERT   | 92.3 P 77.1 F1 74.9 | 86.2 P 83.0 F1 79.0 | 88.6 P 82.3 F1 81.2 | 97.2 P 98.0 F1 97.7  |
| Emulated: + `gliner-multi-pii-q8` | 99.7 P 60.7 F1 66.0 | 95.9 P 61.8 F1 78.1 | not run             | not run              |
| **Desktop app (real pipeline)**   | 99.7 P 60.7 F1 66.5 | 95.9 P 61.8 F1 78.6 | 99.3 P 71.2 F1 75.7 | 100.0 P 98.1 F1 98.1 |

The app reproduces the emulation's character figures exactly and counts slightly more whole entities
as found (entity recall 98.8 against 97.7 % on Nemotron-PII); the two merges differ in detail (the
app's `mergeSpans` against the short Python version) and the cause of that small gap was not traced.
Against the browser app the desktop app gains 7 to 11 points of character recall on the three
independent sets and 2.8 on our own holdout, and loses 11 to 21 points of character precision on the
independent sets (none on the holdout). Entity F1 falls on Nemotron-PII and Gretel, where precision
weighs most, is about level on MultiGraSCCo and rises on the holdout: the desktop app finds more at
the price of more review, which is the trade this project makes (recall over precision).
Results: `eval/results/comparison_desktop.json`, row "desktop app (real pipeline)".

To repeat (after the steps above, with the model installed):

```bash
cd desktop && cargo build --release -p pii-lens-gliner --example run_jsonl && cd ..
./desktop/target/release/examples/run_jsonl <model dir> eval/data/<set file>.jsonl \
  eval/out/desktop/<set>.ids eval/out/desktop/<set>_rust-q8.jsonl
EVAL_INPUT=eval/data/<set file>.jsonl EVAL_BASE=eval/out/desktop/<set>_q8.jsonl \
  EVAL_EXTENDED=eval/out/desktop/<set>_rust-q8.jsonl EVAL_OUTPUT=eval/out/desktop/<set>_app.jsonl \
  npx vitest run --config eval/vitest.config.ts eval/harness/desktop.eval.ts
python -I eval/comparison/score_desktop.py score eval/out/desktop
```

This measures text analysis. PDFs go through the same detectors, with layout-aware rules; the
desktop app's PDF path is checked by `desktop/e2e/pdf.e2e.ts` (see `desktop/README.md`).

## Repeated mentions, measured (December 2026)

Both apps mask the other mentions of a value found once (`src/core/repeats.ts`). The earlier tables were
made without that step. Character recall and precision without and with it:

| Set          | Browser app (documents)              | Desktop app (documents)              |
| ------------ | ------------------------------------ | ------------------------------------ |
| Nemotron-PII | 91.0 to 92.5, P 76.6 to 76.7 (1,000) | 99.7 to 99.7, P 60.7 to 60.3 (150)   |
| Gretel       | 86.8 to 86.8, P 81.6 to 81.5 (1,000) | 99.3 to 99.3, P 71.2 to 71.2 (150)   |
| MultiGraSCCo | 84.9 to 85.0, P 80.1 to 79.9 (189)   | 95.9 to 95.9, P 61.8 to 61.4 (50)    |
| Own holdout  | 97.6 to 97.6, P 98.1 to 98.1 (1,500) | 100.0 to 100.0, P 98.1 to 98.1 (150) |

It never costs more than 0.4 points of precision, so it stays on. In the desktop app the larger model has
already found those mentions and the step adds nothing measurable.
Results: `eval/results/repeats.json`, script `score_repeats.py`.

## Spanish administrative and court documents (December 2026)

`eval/src/pii_eval/spanish.py` writes 400 synthetic judgments, decrees, payslips and minutes, with laws,
articles and amounts that must stay. **Same author as the rules, only eight templates, and the rules for
streets, titled names and sentence numbers were written after a first run showed those gaps**: the numbers
show what is covered, they are not independent evidence. We know of no independent Spanish set of this kind.

| System                                                          | Documents | Char recall | Char precision |
| --------------------------------------------------------------- | --------- | ----------- | -------------- |
| Browser app, without the Spanish rules                          | 400       | 72.2        | 93.6           |
| Browser app, before the organization rules                      | 400       | 90.9        | 94.9           |
| Browser app, before giving back form labels                     | 400       | 97.2        | 95.1           |
| **Browser app**                                                 | 400       | 97.2        | 96.0           |
| Browser app, model off, before the organization rules           | 400       | 53.9        | 97.9           |
| Browser app, model off                                          | 400       | 68.9        | 96.4           |
| **Browser app with the larger model**                           | 150       | 99.9        | 94.6           |
| Desktop app, before the organization rules (not measured again) | 150       | 97.7        | 94.5           |

Every identifier, street, e-mail, phone and date is fully covered in all of them. What is left in the browser app
is 10% of names, mostly in capitals with no title before them. **The organization rules were also written after seeing
that these documents' companies and courts were missed**, so the gain on other texts will be smaller: on our own
holdout it is 0.2 points. They had 4 hits outside an annotated value in about 2,700 documents of the other four sets
and changed precision by at most 0.1 points.
**Form labels** (`src/core/ner/form-labels.ts`): the model layer no longer covers a known label in front of a colon
("Domicilio:", "NIF:"). With and without that step, not one character of an annotated value was uncovered in these 400
documents, 700 of our own test set, 500 each of Nemotron-PII and Gretel, and the 189 of MultiGraSCCo; precision rose by
0.9 points here and by at most 0.1 in the others. The rows of the larger model and of the desktop app were not
measured again as a whole; on 40 documents the larger model kept its recall and gained 0.7 points of precision.
The larger model's rows come from `eval/harness/gliner.eval.ts` and then `desktop.eval.ts`.
On the four sets above the earlier Spanish rules changed recall by 0 to 0.1 points and precision by none; not one of
their hits fell outside an annotated value. Results: `eval/results/spanish.json`, script `score_spanish.py`.
