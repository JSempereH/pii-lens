# 0009 Recasing, context words, locale packs and an allowlist

Date: 2026-11-09
Status: accepted

## Context

A comparison with Microsoft Presidio (`eval/comparison/README.md`) showed two things. PII Lens was
clearly weaker on all-lowercase and all-uppercase text, where its cased NER model sees almost nothing.
And a few ideas from Presidio's design were missing: context words, an allowlist, and rules that declare
the language they are for. Reading the misses of the rules layer also showed that French had never been
supported: French month names and French phone numbers were not recognized at all.

## Decision

1. **Recasing.** When `classifyCasing` says a text is all lowercase or all uppercase, the model reads each
   word in Title Case (`src/core/ner/recase.ts`). Only the model input changes. Offsets, spans and the text
   shown to the user are untouched. `recase: "off"` restores the old behaviour and the harness exposes it
   (`EVAL_RECASE=off`) so the effect can be measured. The casing warning stays, with a softer message.
2. **Context words** (`src/core/rules/context.ts`). A rule may declare words that, when nearby, raise its
   score (never to 1, which stays reserved for checksums), or that are required for the rule to fire at all.
   Used for: loose digit strings after "phone", "teléfono" and similar (`phone.context-digits`),
   identifiers introduced by their name such as "passport no." (`id.keyword`), and the lower-confidence
   Spanish phone and postcode rules.
3. **Locale packs.** Rules declare `locales` (`en`, `es`, `de`, `fr`) or none for language independent rules.
   `rulesFor(locales)` builds a pack. The app still runs every rule, because documents mix languages and
   recall comes first. French dates (`août`, `1er mars`) and phone numbers were added this way.
4. **Allowlist** (`src/core/allowlist.ts`). Values or `/regex/` patterns the automatic layers never flag.
   It silences rules and model only: terms the user marks or lists still win. The audit report records how
   many entries exist and how many findings they silenced, so a silenced finding is never invisible.

## Update: recasing decides per sentence

The first version decided for the whole text and needed 40 letters, so a short phrase such as
"maria sanchez" was never recased. It now decides sentence by sentence and ignores the first letter
of each sentence (`classifySentence`). A lowercase name inside a sentence that also has capitals is
not caught by default. The high and maximum recall profiles add a second reading with every
lowercase word in Title Case and keep the stronger one (`recase: "aggressive"`). Measured on the test
split: recall unchanged, entity precision 95.9% to 92.2%. Reading Title Case everywhere instead of in
addition cost recall, 98.1% to 95.7%, so it was rejected.

A model that is already stored and verified in the browser now turns itself on, since it costs no
network. Turning it off by hand is respected until the page is reloaded.

## Consequences

- Casing thresholds were calibrated on the old model behaviour, so calibration was regenerated (ADR 0008).
- The recasing result is measured on synthetic text made by lowercasing or uppercasing normal text. Real
  lowercase text (chat messages, speech transcripts) is messier, so the gain there is unmeasured.
- Context words add rules whose precision depends on prose: "id card" or "call" can appear near digits that
  are not personal. They are scored below checksum rules for that reason.
- The French gap was first seen in test split misses and then confirmed on the calibration split. The test
  split is therefore no longer a pure holdout for that change. A new split with a new seed, generated after
  the changes, is reported separately (`docs/results.md`).
