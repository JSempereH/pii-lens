# PII Lens

Auditable, free PII detection and redaction that runs 100% in your browser.

PII Lens finds personal data in text and documents, shows you exactly what it would mask, lets you
decide how, and lets you add or remove items by hand. Nothing you open is uploaded. There is no
backend.

> **Not a guarantee of anonymization.** PII Lens is a detection and redaction aid. Automated
> detection misses things, and pseudonymized data (including substituted and hashed values) is still
> personal data under the GDPR. Always review the output before sharing it.
> See [what it does not do](docs/limitations.md).

## What it does

| Area                   | What you get                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Detection**          | Rules with checksum validators (email, URL, IP, IBAN, cards, Spanish and German IDs, Spanish court and administrative identifiers, phones, dates, postal codes) plus an optional multilingual language model for names, organizations, places                                                                 |
| **Purpose**            | Profiles for publishing, sharing or using with an AI, including the AEPD's way of masking the DNI. Saved as a file                                                                                                                                                                                            |
| **Batches and record** | Desktop app: several files or a ZIP at once. A certificate (HTML) of each export, without original values                                                                                                                                                                                                     |
| **Languages**          | Interface in English and Spanish                                                                                                                                                                                                                                                                              |
| **Review**             | Highlighted original, findings with confidence, ignore or restore any value, mark what was missed, list terms to always mask                                                                                                                                                                                  |
| **Masking**            | Typed tags (`[EMAIL_1]`, same value same number), black bars, asterisks that keep the last N characters, or coherent realistic substitutes                                                                                                                                                                    |
| **PDF review**         | The PDF is shown page by page with every mask drawn over it. Click a box to see the text it hides, the tag it becomes and the rule or model behind it. Drag to move, drag the handles to resize, drag on empty space to add one, Delete to remove one. The hidden text is recomputed from the box as you drag |
| **Candidates**         | Desktop app: how many values may be personal data, how many are left to review, confirmed or left visible, by type. One click or key masks a value or leaves it visible everywhere, with search, filters, bulk actions and undo                                                                               |
| **Documents**          | `.txt`, `.docx` (edited in place, metadata and tracked deletions removed, output verified), `.pdf` (rasterized with black boxes, output verified to have no text layer) and scans or photos (`.png`, `.jpg`, `.webp`) read with OCR                                                                           |
| **Audit**              | A JSON report of every decision, with no original text, no hashes of values and no substitutes                                                                                                                                                                                                                |
| **Risk**               | A re-identification checklist (not a probability), including a second scan of the masked text                                                                                                                                                                                                                 |
| **Calibration**        | Per-type model thresholds from conformal calibration, with the evidence for where the guarantee holds and where it cannot                                                                                                                                                                                     |

## Privacy by design

1. No network calls with your content. A strict CSP, a lint rule and tests enforce it
   ([decision 0002](docs/decisions/0002-network-policy.md)).
2. The language models are **opt-in**. Turning one on downloads it once from huggingface.co (138 MB, or
   411 MB for the larger and slower one),
   verifies every file against a pinned SHA-256, and runs in a Web Worker. Your text is never sent.
3. Nothing is stored except the downloaded model files (and you can delete them in one click) and your
   choice of language and detection switch. Terms,
   decisions and substitute seeds live in memory only.
4. Your host and Hugging Face can see your IP address. They never see your text
   ([details](docs/limitations.md#privacy-of-the-tool-itself)).

## How well does it work?

Measured on 1,500 synthetic documents (4 languages), with 95% bootstrap intervals.
Full tables (per type, per language, quantization, calibration) are in **[docs/results.md](docs/results.md)**.

| System                            | Character recall | Character precision |
| --------------------------------- | ---------------- | ------------------- |
| Naive regex and capitalized words | 74.5%            | 87.7%               |
| PII Lens rules only               | 58.1%            | 97.6%               |
| PII Lens rules + model (int8)     | **97.4%**        | 97.8%               |
| ... on properly cased text only   | 98.1%            |                     |
| ... on all-lowercase text only    | 93.8%            |                     |

What the evaluation taught us, stated plainly:

- The model finds nearly all properly capitalized names (99.8%) and almost none in all-lowercase text
  (3.6%). Reading all-lowercase and all-uppercase text in Title Case lifts the combined recall on those
  texts from about 60% to about 93% on synthetic data, and the app still warns about them. Real lowercase
  text is messier and was not measured.
- Presidio with default settings reaches 84.8% character recall on the same English, Spanish and French
  documents (`eval/comparison/README.md`), against 97.2% for PII Lens. This data was written for PII Lens
  and Presidio was not tuned, so read the gap as an upper bound.
- int8, fp16 and fp32 weights are indistinguishable on our data. int8 is 4 times smaller and the fastest.
- On cased text the default threshold is already close to the best achievable recall. The remaining
  misses are entities the model scores at about zero, which is why review and the term list matter.
- The data is synthetic and written by the same author as the rules, so structured types look better
  than they will on real documents. See the notice at the top of the results page.

## Status

Work is organized in milestones. Each one was reviewed before the next started.

| Milestone | Scope                                                         | State |
| --------- | ------------------------------------------------------------- | ----- |
| H0        | Scaffolding, CSP, privacy tests, CI                           | Done  |
| H1        | Text MVP: rule layer with validators, highlighting, masking   | Done  |
| H2        | In-browser NER model, Web Worker, layer merging               | Done  |
| H3        | Manual review, coherent substitutes, audit export             | Done  |
| H4        | DOCX and PDF with real redaction                              | Done  |
| H5        | Evaluation: synthetic data, baselines, quantization           | Done  |
| H6        | Conformal threshold calibration, re-identification risk       | Done  |
| H7        | Launch: results, limitations page, contribution guide         | Done  |
| H8        | OCR for scanned pages and photos, measured on synthetic scans | Done  |

## Getting started

Requires Node 22 or newer. Python 3.10+ only for the evaluation.

```bash
npm ci
npm run dev        # dev server
npm run check      # typecheck, lint, format check, unit tests
npm run build      # production build (CSP injected)
npm run test:e2e   # Playwright against the production build
```

First time running end-to-end tests: `npx playwright install chromium` (on Linux, also
`sudo npx playwright install-deps chromium` for the system libraries).

Visual PDF checks: `make pdf-visual` redacts 26 synthetic PDFs (hand-written layouts, a filled-in
form, scans, and Chromium prints) in the production build, renders original and output, and checks pixel by
pixel that no part of a value survives. It writes a gallery to `test-results/pdf-visual/index.html`
(original, output, and what went wrong), with the input and output PDFs next to it.
`PDF_VISUAL_DIR=/folder make pdf-visual` adds your own PDFs to the gallery, for a check by eye
(they stay on your machine). A PDF there that draws its values in pure red (`#ff0000`) and has a
`name.json` next to it with `{"secrets": ["value", ...]}` gets the same pixel checks.

Model tests are skipped by default (the model is 138 MB, and 411 MB the larger one, `e2e/large-model.spec.ts`). To run them:

```bash
PII_LENS_E2E_MODEL=live npx playwright test e2e/model.spec.ts        # real download
PII_LENS_MODEL_FIXTURES=/dir npx playwright test e2e/model.spec.ts   # offline, files from /dir
PII_LENS_MODEL_TESTS=1 npx vitest run src/core/ner/model.integration # real model in Node
```

### Reproducing the evaluation

```bash
make eval-test     # Python tests (standard library only)
make eval          # generate data, run the real detectors, compute metrics, write docs/results.md
```

`make eval` downloads the fp16 and fp32 weights (about 800 MB) once, for the quantization study, and
takes roughly twenty minutes. See [`eval/README.md`](eval/README.md).

## Project layout

```
src/
  app/           application shell
  components/    UI components
  core/          domain types, Detector interface, rules, NER worker, merging, masking,
                 review, audit, risk, DOCX and PDF redaction
  hooks/         React hooks (debounced detection, model control)
  styles/        Tailwind theme and fonts
config/          CSP definition shared by the build and tests
e2e/             Playwright tests
eval/            offline evaluation (Python) and the Node harness that runs the real detectors
desktop/         desktop app (Tauri, Linux): the same app plus a larger model run natively
docs/decisions/  architecture decision records
docs/            results, limitations, rule catalogue, third-party licenses
```

## Design principles

1. **Privacy by design.** No network calls with user content.
2. **Recall over precision.** A missed identifier is the serious failure, so defaults favor catching more and the user reviews false positives.
3. **Auditable.** Every decision is recorded and exportable. Reports never contain the original text.
4. **Honest claims.** No "GDPR compliant" language anywhere. Limits are documented next to the features.
5. **No real data.** Tests and evaluation use only synthetic or properly licensed public data.

## Documentation

- [Results](docs/results.md) and [limitations](docs/limitations.md)
- [Decision records](docs/decisions/README.md): stack, network policy, license, merge policy, NER model,
  review and audit, documents, calibration and risk
- [Desktop app](desktop/README.md): extended detection with a larger model, Linux
- [Rule catalogue](docs/rules.md)
- [Third-party licenses](docs/third-party.md) (and the [Rust crates](docs/third-party-rust.md) of the desktop app)
- [Contributing](CONTRIBUTING.md) and [security policy](SECURITY.md)

## Deployment

The build is fully static and uses relative paths, so it works on GitHub Pages
(see `.github/workflows/pages.yml`, manual trigger) and Cloudflare Pages. The build
also emits a `_headers` file carrying the full CSP for hosts that support it, and the
headers that let the larger model use several threads, which makes it almost twice as fast.

## License

[EUPL-1.2](LICENSE). Model weights and datasets keep their own licenses, documented per asset
([third-party licenses](docs/third-party.md)).
