# Independent evaluation data

Our own synthetic set was written by the same author as the rules, so it flatters them. This folder
measures the shipped detector on data somebody else generated. Nothing here is committed, bundled with
the app or used for training: the data stays in `eval/.external-data` (git-ignored) and is only read by
the offline evaluation.

## Data

| Dataset                                                                                                              | License                                               | Documents used                                | Language                |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------- | ----------------------- |
| [`nvidia/Nemotron-PII`](https://huggingface.co/datasets/nvidia/Nemotron-PII), test split                             | CC BY 4.0 (card: "ready for commercial use")          | 1,000 random (500 `us`, 500 `intl`) of 50,000 | English                 |
| [`gretelai/gretel-pii-masking-en-v1`](https://huggingface.co/datasets/gretelai/gretel-pii-masking-en-v1), test split | Apache-2.0                                            | 1,000 random of 5,000                         | English                 |
| [`MultiGraSCCo` v2](https://zenodo.org/records/19489040) (Baroud et al. 2026, built on GraSCCo), PHI annotations     | CC BY 4.0 (checked in the Zenodo record, MD5 matches) | all 189: 63 German, 63 English, 63 French     | German, English, French |

All three are synthetic (MultiGraSCCo: synthetic clinical letters). Revisions and SHA-256 hashes are pinned in `manifest.json`. The sample is drawn with a
fixed seed (`prepare.py`). Attribution: NVIDIA Corporation, Nemotron-PII (2025), CC BY 4.0. Baroud et al.
(2026), MultiGraSCCo, arXiv:2603.08879, Zenodo 10.5281/zenodo.19489040, CC BY 4.0.

MultiGraSCCo has two annotation levels. PHI (direct identifiers: names, dates, places, contact) is what
PII Lens claims to detect and is the only level used. IPI (indirect identifiers such as circumstances or
relative time) is out of scope and is not read. Only German, English and French are used, the
languages of our rules. The other languages of the corpus are not scored.

**Not used, and why** (also in `manifest.json`): `ai4privacy/open-pii-masking-500k-ai4privacy`, whose card
contradicts itself on the license (field `other`, name `cc-by-4.0`), imposes the Llama Community License
and says commercial use may need written permission; `ai4privacy/pii-masking-400k`, which is academic and
non-commercial only. `TAB` (ECHR judgments, MIT) was left out on purpose: it contains real people's names,
and this project only uses synthetic or properly licensed data.

## Where the data lives

- `eval/datasets/` is tracked. It holds the MultiGraSCCo files and the dataset cards.
  The Nemotron-PII and Gretel test splits are git-ignored (size, and key-like synthetic strings), so `fetch.py` downloads them (see `eval/datasets/NOTICE.md`).
- `eval/.external-data/` is the working copy, git-ignored. `fetch.py` fills it from `eval/datasets/`
  when the hash matches, and downloads from Hugging Face when the tracked copy is missing.

## Reproduce

```bash
python eval/external/fetch.py                      # downloads and verifies the hashes
pip install pyarrow && python -I eval/external/prepare.py 1000
for cfg in none q8; do for ds in nemotron-pii gretel-pii-masking-en; do
  EVAL_INPUT=eval/data/external_$ds.jsonl EVAL_OUTPUT=eval/out/ext/${ds}_$cfg.jsonl \
  EVAL_DTYPE=$cfg EVAL_CACHE=$PWD/eval/.model-cache \
  npx vitest run --config eval/vitest.config.ts eval/harness/run.eval.ts; done; done
python -I eval/external/score.py                   # writes eval/results/external.json
```

`none` is the rules layer alone, `q8` is the shipped configuration (rules plus the language model).

## How labels are handled

Each dataset has its own label set. `prepare.py` maps a label to one of our types only when it is
unambiguously one of the things PII Lens claims to detect (names, email, phone, address parts, company,
date of birth, SSN/national/tax id, card, IP, URL). The typed numbers below use only those. Every other
label (occupation, gender, religion, passwords, customer and employee ids, times, etc.) stays in the data
and is reported per original label in `eval/results/external.json`, so nothing is hidden by the mapping.
The mapping is a judgment call: `city`, `postcode` and `street_address` count as ADDRESS, `country`,
`state` and `county` do not.

## Results

Two rounds, because the rules were improved after the first one.

1. **First round** (the default sample, 1,000 documents each): character recall of rules + model was
   86.7 % on Nemotron-PII and 81.9 % on Gretel, against 97.4 % on our own synthetic test set.
2. **Rule changes** made from the misses of that sample: cards that fail Luhn but are written in card
   groups (confidence 0.5), US social security numbers with a valid structure, and postal codes with a
   keyword, a US state or the country next to them (plus Canadian codes). See `docs/rules.md`.
3. **Second round on documents nobody had looked at** (`EXT_SEED=777`, only documents that were not in
   the first sample: 980 from Nemotron-PII and 794 from Gretel). This is the number to quote, because
   the rules were not fitted to it. 95 % bootstrap intervals over documents.

| Dataset      | Configuration | Character recall (fresh sample) | Entity recall | Entity precision |
| ------------ | ------------- | ------------------------------- | ------------- | ---------------- |
| Nemotron-PII | rules only    | 64.7 % [62.9, 66.7]             | 42.4 %        | 62.1 %           |
| Nemotron-PII | rules + model | **90.5 %** [89.3, 91.5]         | 85.8 %        | 63.4 %           |
| Gretel       | rules only    | 55.8 % [52.9, 58.9]             | 59.0 %        | 76.2 %           |
| Gretel       | rules + model | **87.2 %** [85.8, 88.5]         | 90.3 %        | 72.4 %           |

On the first sample, which the rules were fitted to, the same configuration reaches 91.1 % and 86.5 %.
The two samples agree, so the gain is not an artifact of having looked at the misses. On our own test
set the rules alone are unchanged (58.1 % character recall, 97.6 % character precision, 95.2 % entity
precision before and after), so the new rules did not cost precision there.

Characters masked by rules + model, by original label (Nemotron / Gretel), first round and fresh sample:

| Original label                                          | First round              | Fresh sample    | What is left                                                                                   |
| ------------------------------------------------------- | ------------------------ | --------------- | ---------------------------------------------------------------------------------------------- |
| `credit_debit_card` / `credit_card_number`              | 10.7 % / 66.1 %          | 98.2 % / 93.9 % | Cards are matched without Luhn only when written in groups.                                    |
| `ssn`                                                   | 38.0 % / 48.7 %          | 100 % / 84.1 %  | Gretel also has UK national insurance numbers and space separated numbers, which have no rule. |
| `postcode`                                              | 13.9 % / 46.0 %          | 67.9 % / 70.8 % | A bare code with no keyword, state or city nearby is not matched.                              |
| `company_name`                                          | 64.8 % / 82.5 %          | 66.1 % / 76.5 % | Model only.                                                                                    |
| `street_address`                                        | 61.8 % / 62.7 %          | 67.1 % / 65.8 % | Not investigated beyond examples of misses (`27 Skimmer Dr`, `341 N 77th St`, `14 Hwy 192`).   |
| `first_name`, `last_name`, `name`                       | 88 to 89 %, 89 to 99 %   | similar         | Model only. A missed surname is a partial leak.                                                |
| `email`, `url`, `phone_number`, `date_of_birth`, `ipv4` | 97 to 100 %, 77 to 100 % | similar         | Rules.                                                                                         |

Reproduce the second round with `EXT_SEED=777 python -I eval/external/prepare.py 1000`, the same harness
commands with `_s777` in the file names, and `EXT_SUFFIX=_s777 python -I eval/external/score.py`.

## Results on MultiGraSCCo (clinical letters, three languages)

All 189 documents, scored with the current rules (version 0.3.0). The rules were not adjusted using
this corpus, except the month and year date rule described below. 95 % bootstrap intervals over documents.

| Configuration | Character recall        | Entity recall | Entity precision |
| ------------- | ----------------------- | ------------- | ---------------- |
| rules only    | 41.8 % [39.1, 44.3]     | 45.3 %        | 98.7 %           |
| rules + model | **84.5 %** [82.7, 86.2] | 76.9 %        | 80.0 %           |

By language (rules + model, character recall): English 87.4 %, French 83.5 %, German 82.5 %.

Characters masked by rules + model, by original label:

| Original label                              | Spans        | Rules      | Rules + model  | Note                                                                                                                      |
| ------------------------------------------- | ------------ | ---------- | -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `NAME_PATIENT`, `NAME_DOCTOR`               | 495, 459     | 0 %        | 92 %, 96 %     | Model only.                                                                                                               |
| `LOCATION_CITY`                             | 177          | 47 %       | 95 %           |                                                                                                                           |
| `LOCATION_HOSPITAL`                         | 108          | 0 %        | 81 %           | Model only.                                                                                                               |
| `LOCATION_STREET`                           | 108          | 0 %        | 78 %           |                                                                                                                           |
| `LOCATION_ZIP`                              | 114          | 66 %       | 67 %           | Bare codes without a keyword or state are not matched.                                                                    |
| `CONTACT_PHONE`, `CONTACT_FAX`              | 54, 21       | 83 %, 89 % | same           |                                                                                                                           |
| `DATE`                                      | 2,082        | 78 %       | 78 %           | See below.                                                                                                                |
| `NAME_TITLE` (Frau, Herr, Dr.), `ID`, `AGE` | 417, 174, 73 | 0 to 7 %   | 5 %, 12 %, 0 % | Not mapped to a type: titles and ages are not what the tool claims to find, and `ID` here means case and patient numbers. |

**Dates are the largest gap.** They are 57 % of the mapped annotations, and the 688 missed ones are all
partial dates: `11/28` (225), a bare year such as `2007` (168), `04/2018` (106), `1/26` (46), a month and
year in words such as `Januar 2033` (26), a lone month or number. The rules require a full date on
purpose (see `docs/rules.md`), because `2007` or `11/28` appear all over ordinary text. A clinical
letter annotates them, so on this corpus the dates cost recall. The `date.month-year` rule ("Januar 2033")
was added after this analysis, so MultiGraSCCo is no longer untouched for dates: with it, rules + model
moved from 83.9 % to 84.6 % character recall and precision did not change. Nemotron-PII, which the rule
was not designed on, also gained slightly on dates (90.8 % to 91.5 %). Bare years and `11/28` stay
unmatched.

Entity precision is 80.0 % (72.8 % before the model filter below). The next section looks at where the
rest comes from.

## Where the false positives come from

An entity counts against precision when no gold span of the same type overlaps it. That mixes three
different things, so `fp_analysis.py` asks what the corpus says about the characters of every masked span
(rules + model, before the filter below):

| Corpus says                                          | Nemotron-PII | Gretel | MultiGraSCCo |
| ---------------------------------------------------- | ------------ | ------ | ------------ |
| same type (correct)                                  | 61.8 %       | 73.1 % | 72.8 %       |
| other type (right place, other label)                | 2.7 %        | 5.7 %  | 3.7 %        |
| another annotation we do not map (masked on purpose) | 29.3 %       | 10.0 % | 1.1 %        |
| nothing at all                                       | 6.1 %        | 11.2 % | 22.4 %       |

Only the last row is an error by the corpus' own standard, and even it includes real entities the corpus
does not annotate (`Facebook`, `Bank of America`, `Dr. Smith`, ISO dates in Gretel). I read 120 of those
spans (40 per dataset, random). The pattern is consistent:

- **The rules are clean**: fewer than 1 % of rule spans fall in "nothing", except ISO dates that Gretel
  does not annotate. One real rule error was found: network constants (`255.255.255.0`, `0.0.0.0`),
  now excluded.
- **Almost all the noise is the model, and most of that is ORG** (50 to 90 % of its ORG spans are
  unlabelled on every dataset). It marks generic nouns (`team`, `company`, `management`), form field
  labels (`Timestamp`, `Issuing Agency`, `Borrower`, `DOB`), and short abbreviations (`UAT`, `HR`, `MAC`,
  `EAP`, `CBC`, `GFR`). On the clinical letters it also marks lowercase medical words as places, people
  or organizations (`thorax`, `hanche`, `gauche`, drug names).
- Real entities that the corpus does not annotate are a floor under the measured precision. I did not
  try to count them: that needs a person, not a script.

What was tried, in the order of what it bought:

| Idea                                                                   | Result                                                                                                                                                                                                                                              | Kept |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Stricter model threshold per type                                      | Precision moves by 0 to 1 point and recall drops by 0.5 to 4 (`threshold_sweep.py`). The wrong spans are scored 0.9 to 1.0, so no threshold separates them. The one exception is ORG on the clinical letters (+7 precision for 2 points of recall). | No   |
| Hide rule-validated values from the model                              | MultiGraSCCo: precision +3.0, recall -0.6. Nemotron-PII: precision +0.8, recall -0.2. A trade, not a gain.                                                                                                                                          | No   |
| Three plausibility checks on model spans (`src/core/ner/plausible.ts`) | Table below.                                                                                                                                                                                                                                        | Yes  |
| Network constants in the IPv4 rule                                     | Removes a handful of spans, no recall change.                                                                                                                                                                                                       | Yes  |

The plausibility checks drop a model span that is (a) one or two characters long and not a person,
(b) an all-caps word of up to four characters labelled ORG or ADDRESS, or (c) written in lowercase, not
a person, on a line that has capitals elsewhere. People are exempt from (a) and (c) because a lowercase
name next to normal text is something the recasing is meant to find, and the aggressive profiles skip (c).

| Set                            | Character recall | Entity precision |
| ------------------------------ | ---------------- | ---------------- |
| Nemotron-PII                   | 91.1 → 91.1 %    | 62.3 → 65.5 %    |
| Nemotron-PII (fresh)           | 90.6 → 90.6 %    | 60.2 → 63.4 %    |
| Gretel                         | 86.6 → 86.5 %    | 73.1 → 74.3 %    |
| Gretel (fresh)                 | 86.9 → 86.8 %    | 71.9 → 72.8 %    |
| MultiGraSCCo                   | 84.6 → 84.5 %    | 72.8 → 80.0 %    |
| Own held-out set (4 languages) | 97.49 → 97.45 %  | 95.8 → 96.5 %    |

Caveats on this result: the checks were written after reading the false positives of these samples,
so the gain on the first Nemotron and Gretel samples and on MultiGraSCCo is partly fitted. The fresh
samples (not used to choose the checks) show a smaller gain, 0.9 to 3.2 points, with the same recall.
On our own held-out set, all-caps text lost 0.7 points of recall (54 documents), lowercase and
mixed text did not change. Spanish was not measured on independent data.

A fix to the scoring itself: Nemotron-PII reuses 7 `uid` values for different documents, so predictions
of one document were scored against the other. Ids are now made unique in `prepare.py`. The first-round
figures above were taken before this and move by 0.5 points at most; the tables use the corrected values.

## The pair that was tried (DistilBERT + Rampart), not shipped

Everything above, unless a row says otherwise, measures the first model alone. The app ran the first
model and Rampart together for a short time and no longer does (`docs/decisions/0013-second-model.md`).
Measured with the real code at that time (the `ensemble` mode of the harness was removed with it, so
these tables are a record, not something `make` reproduces):

| Set                            | Character recall | Entity recall | Entity precision |
| ------------------------------ | ---------------- | ------------- | ---------------- |
| Nemotron-PII                   | 91.1 → 94.5 %    | 86.4 → 93.7 % | 65.5 → 54.9 %    |
| Nemotron-PII (fresh)           | 90.6 → 94.3 %    | 85.8 → 93.4 % | 63.4 → 53.6 %    |
| Gretel                         | 86.5 → 95.6 %    | 90.5 → 96.0 % | 74.3 → 55.1 %    |
| Gretel (fresh)                 | 86.8 → 96.0 %    | 90.3 → 95.8 % | 72.8 → 53.9 %    |
| MultiGraSCCo                   | 84.5 → 86.6 %    | 76.9 → 78.4 % | 80.0 → 75.2 %    |
| Own held-out set (4 languages) | 97.45 → 98.47 %  | not scored    | 96.5 → 92.5 %    |

Precision falls by more than the naive union below suggested for the English corpora (10 and 19
points on the fresh samples) and by less on our own set (4 points): the earlier figure counted
overlapping spans twice. Median model time per document rose by about 50 %. The rest of this
document, including the plausibility-check table, describes the first model alone.

## Other models on the same independent data

ADR 0012 rejected two smaller models after measuring them only on our own synthetic set, and asked to
revisit when independent data existed. Both were run again on these three corpora through
`eval/harness/models.eval.ts` (same rules, windows and decoding, default threshold, pinned revisions,
q4 weights, no premask). Rules are included in every row.

| Dataset      | System                   | Character recall | Entity precision | Masked spans with no annotation |
| ------------ | ------------------------ | ---------------- | ---------------- | ------------------------------- |
| Nemotron-PII | DistilBERT (shipped)     | 91.1 %           | 65.5 %           | 4.0 %                           |
| Nemotron-PII | newmean-pii-small (7 MB) | 84.9 %           | 49.6 %           | 4.1 %                           |
| Nemotron-PII | Rampart (15 MB)          | 85.8 %           | 54.6 %           | 1.7 %                           |
| Gretel       | DistilBERT (shipped)     | 86.5 %           | 74.3 %           | 9.9 %                           |
| Gretel       | newmean-pii-small        | 87.2 %           | 52.9 %           | 6.9 %                           |
| Gretel       | Rampart                  | **94.5 %**       | 57.1 %           | 5.0 %                           |
| MultiGraSCCo | DistilBERT (shipped)     | 84.5 %           | 80.0 %           | 14.9 %                          |
| MultiGraSCCo | newmean-pii-small        | 82.7 %           | 62.5 %           | 29.6 %                          |
| MultiGraSCCo | Rampart                  | 74.3 %           | 86.8 %           | 8.4 %                           |

Reading it:

- **Neither small model replaces the shipped one.** newmean is worse or equal everywhere. Rampart has
  fewer unannotated spans (it is a PII model, not a general NER) and better recall on Gretel, but it
  loses 5 to 10 points of recall on Nemotron-PII and MultiGraSCCo, and it has no organization or date
  label. Its entity precision looks low because it labels parts differently (separate given and family
  names, city and state as separate spans), not because it marks unannotated words.
- **They are complementary.** Rampart was trained on ai4privacy's OpenPII corpus (CC BY 4.0), not on any
  corpus used here, so these numbers are independent of its training data. Taking the union of
  DistilBERT spans and Rampart spans raises recall a lot on the labels where DistilBERT is weakest:

| Union of the shipped model and Rampart | Character recall | Entity precision (naive, see note) |
| -------------------------------------- | ---------------- | ---------------------------------- |
| Nemotron-PII                           | 91.1 → 94.5 %    | 65.5 → 58.4 %                      |
| Gretel                                 | 86.5 → 95.6 %    | 74.3 → 57.7 %                      |
| MultiGraSCCo                           | 84.5 → 86.6 %    | 80.0 → 78.2 %                      |
| Own held-out set (4 languages)         | 97.4 → 98.5 %    | 96.5 → 81.4 %                      |

Where the extra recall comes from (Nemotron-PII, characters masked): person names 89 → 99 %, street
addresses 72 → 93 %, ID numbers 71 → 95 %, phone numbers 98 → 100 %. On Gretel: street addresses
68 → 88 %, phone 77 → 98 %, ID numbers 80 → 95 %.

- **The price is precision.** The union figures count overlapping spans from the two models separately,
  so they overstate the loss: a real integration would merge overlaps (as `mergeSpans` does) and
  re-score. Even so, it is a recall-for-precision trade and it adds 15 MB to the download and a second
  model run. Not integrated: that is a product decision, and the German and French numbers on our own
  set (recall +1.0 and +1.2) come from synthetic data only.
- Nothing here changes the conclusion that no backend is needed: a second small browser model buys more
  than a bigger server model would, for the weaknesses measured.

Not tried: GLiNER-family models (a 350 MB or larger download, and they need a runtime that this
project does not have), and fine-tuning our own model.

## Caveats

- Nemotron-PII and Gretel are English only. MultiGraSCCo adds German and French but is clinical text, a
  single domain. **No independent data covers Spanish**, which our own synthetic set does.
- Synthetic means LLM-generated. Some values are unrealistic (non-Luhn cards), and the labels were
  produced during generation, not checked by people. Gold errors exist in both directions.
- Entity precision (63 to 80 %) is lower than on our own set partly because a masked word that the dataset did not
  label (for example a `time` or a `country` we do mask) counts as a false positive.
- The model is the shipped one at q8 in Node, not the browser build, and no threshold was tuned on this
  data (the sweep above found none worth shipping).
- The rules were adjusted using the first sample. Use the fresh-sample numbers, and draw another seed
  before the next round of rule changes, because every round that looks at misses uses up a sample.
- 1,000 documents per dataset: the per-label rows with fewer than about 50 spans are noisy.
- This does not show that documents are anonymized. A tool that misses 10 to 13 % of the characters it
  is meant to find cannot be relied on without a human check, which is what the interface says.
