# 0013 A second model (tried, then removed)

Date: 2026-11-23
Status: superseded. The second model was shipped for a short time and removed at the author's request
after a visible false positive (see the last section). The app runs DistilBERT only. The rest of this
record is kept as the evidence behind that decision; it describes the pair as it was built, not as it is.

## Context

On independent corpora (`eval/external/README.md`) the first model, a general named-entity
recognizer, was weak where it matters for a privacy tool: street addresses, identity numbers, some
person names. It is also noisy: it marks generic nouns and short abbreviations as organizations. A
stricter threshold did not help, because its wrong spans are scored 0.9 to 1.0. No backend is needed
to improve this: the weakness is the model's training objective, not its size.

Rampart (15 MB, CC BY 4.0) is trained to recognize private data in seven Latin-script languages.
Alone it is weaker than the first model on two of three corpora and has no organization or date
label, but the two make different mistakes (ADR 0012, update of 2026-11-23).

## Decision

Turning the model on downloads both models, with no second consent step:
one button, one progress bar, one size (153 MB, shown before the click and in the button).

- Both are pinned like the first one: immutable revision, SHA-256 for every file, nothing else is
  cached or used (`src/core/ner/model.ts`, `verified-cache.ts`). The file name `tokenizer.json`
  exists in both repositories, so the repository is part of a file's identity.
- `src/core/ner/ensemble.ts` runs both on the same text and returns every span either found. Overlaps
  are resolved by the existing merge step (ADR 0004), not here.
- The first model keeps its sensitivity profile (thresholds, recasing, plausibility checks). The
  second runs at its default threshold, without recasing (its tokenizer lowercases) and without the
  plausibility checks (tuned on the first model's mistakes). Its given-name and surname tags are
  joined into one person span.
- A failed or tampered file in either repository fails the whole load: the model is on or off.
- The CSP is unchanged: the same two hosts.
- A checkbox in the panel (on by default, remembered in this browser) skips the second model at
  analysis time. The files stay stored, so switching back needs no network. The detector version in
  the audit report says `first-model-only` when it is off.

## Measured (rules + both models, real merge, same harness)

| Set                         | Character recall | Entity precision |
| --------------------------- | ---------------- | ---------------- |
| Nemotron-PII (fresh sample) | 90.6 → 94.3 %    | 63.4 → 53.6 %    |
| Gretel (fresh sample)       | 86.8 → 96.0 %    | 72.8 → 53.9 %    |
| MultiGraSCCo                | 84.5 → 86.6 %    | 80.0 → 75.2 %    |
| Own held-out set            | 97.45 → 98.47 %  | 96.5 → 92.5 %    |

Median model time per document rose by about 50 % (own set: 68 to 107 ms in Node). This is a trade
of precision for recall, chosen because a missed identifier is worse than an extra suggestion that
the user can reject in review. Every span is still reviewed before it is masked.

## Consequences

- The first visit downloads 153 MB instead of 138 MB, plus the 28 MB runtime. Later visits use the
  stored files. Someone who already stored only the first model is asked to download again (the
  panel then says the model is not stored), because the check requires every file.
- More suggestions to review. Precision is the cost; the numbers above are the honest size of it.
- Rampart's license (CC BY 4.0) requires attribution: `docs/third-party.md` and the model panel name
  it, its revision and its license. The weights are not modified or redistributed by this project.
- The measured gain comes from English corpora and German, French and English clinical letters. For
  Spanish only our own synthetic set exists (+1.0 points of recall).
- A switch to turn the second model off was added later, then the whole model was removed (see below).

## Removed

A real report: in "I, Andrés Morales, authorize Raúl Navarro to collect my PhD thesis", Rampart tagged
"thesis" as an address (score 0.79); the first model did not. Applying the first model's plausibility
checks to Rampart's spans would have removed it, but on the same six sets it cost 0.4 to 1.7 points of
character recall (Gretel 95.7 to 94.0, Nemotron 94.5 to 94.1, MultiGraSCCo 86.6 to 86.1, own holdout
98.5 to 97.9) for only 0.2 to 1.1 points of entity precision, because it also drops real lowercase
places and streets. A panel switch to turn the second model off had been added in the meantime.

The author chose simplicity: DistilBERT only. All code for the second model was removed (download,
verification, worker, panel text and switch, harness mode, tests). The measurements above stay as the
record of what the pair did. What it showed still holds: the general-purpose model is weak on street
addresses and identity numbers, and a model trained for private data would help recall at a cost in
precision. Anyone who stored the pair keeps an extra copy of Rampart's files in the browser cache until
they use "Delete stored model".
