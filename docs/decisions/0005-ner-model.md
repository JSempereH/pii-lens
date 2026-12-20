# 0005 NER model

Date: 2026-11-08
Status: accepted

## Context

Rules cannot find names, organizations or places. A model must run in the browser, in
several languages, with a license we can document, and be auditable.

## Decision

Use `Xenova/distilbert-base-multilingual-cased-ner-hrl`, the ONNX conversion of
`Davlan/distilbert-base-multilingual-cased-ner-hrl`, int8 (`model_quantized.onnx`).

| Property       | Value                                                                   |
| -------------- | ----------------------------------------------------------------------- |
| License        | AFL-3.0 (base model card). Weights are fetched at runtime, not bundled. |
| Size           | 138,280,491 bytes in four files (135,359,829 for the weights)           |
| Languages      | ar, de, en, es, fr, it, lv, nl, pt, zh                                  |
| Labels         | PER, ORG, LOC, DATE (the card lists three; the config has DATE as well) |
| Pinned commit  | `c2a4dbf593c57f47004c5bc2d3770d311aee9c43`                              |
| Weights SHA256 | `24a0b98f4dd4cd92842f5a541272f86f760225a64a29928eddef14bdb2edb986`      |

All four SHA-256 values are in `src/core/ner/model.ts` and were checked against a real
download. Runtime: transformers.js 4.3.2 (Apache-2.0), WASM, one thread (multi-threading needs
cross-origin isolation, which static hosting cannot provide).

Design choices:

- **Own alignment.** The tokenizer exposes no offsets, so text is split into words first
  (BERT rules) and each word is tokenized alone. Offsets are exact by construction.
- **No truncation.** Long text is processed in overlapping 510-token windows; each word takes
  the prediction from the window where it is farthest from an edge.
- **Recall-leaning decoding.** A word is flagged when P(not outside) >= 0.5, not only when an
  entity label wins the argmax. Threshold calibration is milestone 6.
- **Mapping.** PER to PERSON, ORG to ORG, LOC to ADDRESS (shown as "Address / place"),
  DATE to DATE. In the merge, rules outrank the model ([0004](0004-merge-policy.md)).
- **Integrity.** A custom cache hashes each file before storing it and refuses unpinned or
  mismatching files; the load then fails and nothing is kept. See [0002](0002-network-policy.md).

## Consequences and honest limits

- Training data is news text (CoNLL 2002/2003 and others). Their licenses are research oriented;
  we redistribute nothing, but users should know the provenance. Domain shift is expected.
- Observed on a small probe set: finds capitalized names in EN, ES, DE and FR; misses all-lowercase
  text; missed one synthetic name in the sample and "ACME CORPORATION"; tags only "Hauptstrasse" in a
  street address; the DATE label never fired on ES or DE dates. This is anecdotal until milestone 5.
- The int8 model cannot use WebGPU, so WebGPU is deferred to the quantization study in milestone 5.
- The first enable costs 138 MB plus a 28 MB runtime (a second model was tried and removed, see [0013](0013-second-model.md)); later visits use the stored files.
- Alternatives seen: `bert-base-multilingual-cased-ner-hrl` (same license, 178 MB int8) is larger;
  `Xenova/bert-base-NER` (MIT) is English only; PII-specific models found had non-commercial or
  no-derivatives licenses.
