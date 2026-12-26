# Architecture decision records

Short, dated notes explaining why a choice was made. One file per decision, numbered.

Every model added to the app needs its own record with: license, parameter count and
download size, ONNX availability (and which quantizations), source URL, date verified,
and the decision. No model ships without one.

## Template

```
# NNNN Title

Date: YYYY-MM-DD
Status: proposed | accepted | superseded by NNNN

## Context
## Decision
## Consequences
```

## Index

- [0001 Stack](0001-stack.md)
- [0002 Network policy](0002-network-policy.md)
- [0003 License](0003-license.md)
- [0004 Merge policy](0004-merge-policy.md)
- [0005 NER model](0005-ner-model.md)
- [0006 Review, substitutes, audit](0006-review-substitutes-audit.md)
- [0007 Documents](0007-documents.md)
- [0008 Calibration and risk](0008-calibration-and-risk.md)
- [0009 Recasing, context, allowlist](0009-recasing-context-and-allowlist.md)
- [0010 PDF box geometry and output format](0010-pdf-box-geometry-and-output-format.md)
- [0011 OCR](0011-ocr.md)
- [0012 Smaller models, rules first, reversible mapping, hybrid PDF](0012-model-comparison-reversible-mapping-hybrid-pdf.md)
- [0013 A second model (tried, then removed)](0013-second-model.md)
- [0014 PDF review view](0014-pdf-review-view.md)
- [0015 Desktop app with a larger model run natively](0015-desktop-app.md)
- [0016 Exact PDF positions, pictures, repeats and candidate review](0016-pdf-positions-pictures-and-candidate-review.md)
- [0017 Profiles, batches, certificate and Spanish interface](0017-profiles-batches-certificate-spanish.md)
- [0018 The larger model in the browser, organizations by rule, and a clearer warning](0018-larger-model-in-the-browser.md)
