# Similar tools, and what we took from them

Desktop research done in November 2026 (companies and the Spanish market: December 2026, below) from public documentation, repositories and model cards. Items
marked "vendor claim" or "not verified" come from marketing pages or search snippets only, and we have
not run any of these tools except where `eval/comparison/` says so (Presidio). The ideas are ours to
reimplement; no code was copied. Licenses matter for any future reuse: this project is EUPL-1.2.

## What we looked at

| Tool                                                      | License           | What is relevant                                                                                                                                         |
| --------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Microsoft Presidio                                        | MIT               | Regex plus validators, NER, context words that raise a score, operators (replace, hash, mask, encrypt), a decision trace. Image redactor is marked beta. |
| LLM Guard (Anonymize)                                     | MIT, archived     | Placeholders with a local vault, so a model answer can be restored.                                                                                      |
| Grepture                                                  | open core         | Rules plus in-process ONNX NER, JSON-safe redaction. Vendor-described; no published evaluation.                                                          |
| Rampart (model and rules)                                 | CC BY 4.0         | 14.7 MB model in transformers.js. Rules mask validated values before the model runs. An honest model card with per-group gaps.                           |
| newmean-pii-small                                         | Apache-2.0        | 7 MB, 54 languages, 256-token windows with stride. Own numbers; weaker on outside sets.                                                                  |
| openai/privacy-filter and textsift                        | Apache-2.0        | Large model on WebGPU, weights cached in OPFS, redact or synthetic-value modes.                                                                          |
| piiranha-v1                                               | CC-BY-NC-ND 4.0   | Not usable here (non-commercial, no derivatives).                                                                                                        |
| Open Redact PDF                                           | Apache-2.0 or MIT | Edits the PDF structure in WASM, fails explicitly on anything unsupported.                                                                               |
| EmbedPDF redaction                                        | MIT               | Mark, then commit; marks can be undone until committed.                                                                                                  |
| PyMuPDF / MuPDF redaction                                 | AGPL              | Concepts only. We use it as a measuring instrument in `eval/`, never in the app.                                                                         |
| doc_redaction                                             | AGPL-3.0          | Page-by-page review, include and exclude lists with fuzzy matching.                                                                                      |
| Acrobat, Nightfall, Private AI, Skyflow, Protecto, Gretel | closed            | Marketing and docs only. Nightfall's context rules and confidence thresholds are documented.                                                             |

We found no tool that combines rules, a browser NER model, OCR and an interactive review in one
client-side app, but the search was not exhaustive.

## Already done here

Validators and context words (ADR 0003, `src/core/rules/context.ts`), a decision per finding with the
rule or layer that made it, sensitivity profiles with calibrated thresholds, overlap resolution with
fixed precedence (manual, user, rules, model), windowed NER for long text, DOCX sanitizing (comments,
tracked changes, metadata, thumbnail), an explicit error for unreadable or password-protected PDFs, allow
and term lists, and a published evaluation with its limits.

## Candidates, and what came of them

1. **Smaller or better multilingual model.** Measured, not adopted. newmean-pii-small (7 MB) and Rampart
   (15 MB) reach 87.9% and 82.8% character recall on our test split against 97.4% for the current model,
   with differences in label definitions that explain part of it (`eval/comparison/README.md`). Their own
   reported numbers remain unverified claims about other data.
2. **Rules first, then the model on the rest.** Measured, not adopted: 21% faster and 0.7 points more
   precise, but 0.3 points less recall overall and up to 2.8 points less on uppercase text.
3. **Reversible mapping kept on the device.** Built (`src/core/mask/mapping.ts`, "Restore after an AI
   chat"). Memory only; a download exists and says it contains the original values. The masked text is
   pseudonymized, not anonymous, and the panel says so.
4. **Hybrid PDF export.** Built as an opt-in checkbox, off by default (`src/core/pdf/copy.ts`,
   `docs/decisions/0012`). Pages that were analysed and have no finding are copied unchanged, with their
   selectable text; everything else is rebuilt as an image. Any failure to copy falls back to images.
5. **A "mark, then commit" step for exports** with a pending count. Not done; small and mostly a clarity
   change.

## Companies, and what buyers ask for (consulted 22 December 2026)

From the vendors' own public pages. **Every line is a vendor claim**; we ran none of these products.

| Company                    | What it offers                                                                                                                    | Source                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Redactable                 | Cloud. Templates, a reason per redaction, certificates, signatures. $49 to $199 a month for 50 to 200 documents                   | <https://www.redactable.com/pricing>              |
| CaseGuard                  | On premises. Documents, video and audio, in bulk                                                                                  | <https://caseguard.com/pricing/>                  |
| Nymiz (Bilbao)             | 102 languages, synthetic replacements, API, on premises. About €200 a month according to <https://anonimizacion.com/>             | <https://www.nymiz.com/>                          |
| Gesgocom Anonimiza (Spain) | Profiles per purpose, the AEPD's way of masking the DNI, ZIP batches, certificate, public official or citizen, own infrastructure | <https://www.gesgocom.es/productos/anonimizacion> |
| Vindica AnonPDF (Spain)    | Legal documents. Its page says the text is sent to Anthropic in the US                                                            | <https://vindica.es/anonpdf>                      |
| AnonDocs (Zaragoza)        | More than 25 Spanish identifiers. Waiting list                                                                                    | <https://anondocs.com/en>                         |
| Limina (was Private AI)    | API and containers for developers                                                                                                 | <https://docs.getlimina.ai/>                      |
| Nightfall                  | Data loss prevention for company applications                                                                                     | <https://www.nightfall.ai/>                       |

What repeats: fast review, several documents at a time, proof of what was done, and no text left under the
box. In Spain, also the AEPD's criterion for identity numbers. The gap this project can fill: Spanish legal
and administrative documents, on the user's own computer, with open code and published measurements.

Open source seen in the same round: Presidio now lives at `data-privacy-stack/presidio` (MIT);
[GLiNER2-PII](https://huggingface.co/fastino/gliner2-privacy-filter-PII-multi) and
[bardsai v3](https://huggingface.co/bardsai/eu-pii-anonimization-multilang-v3) (measured in
`eval/comparison/README.md`: more precise than our desktop model, less recall, so not adopted);
[openai/privacy-filter](https://huggingface.co/openai/privacy-filter) (Apache-2.0, 800 MB or more);
`freelawproject/x-ray` (BSD-2), which finds badly redacted PDFs; the REDACT (arXiv 2606.19881), Heimdal
(2612.13614) and LeakageBench (2609.02207) papers.

| Function asked for                                             | Here                                             |
| -------------------------------------------------------------- | ------------------------------------------------ |
| Review on the page, text really removed, output checked        | yes                                              |
| Tags, asterisks, realistic substitutes, reversible             | yes                                              |
| Spanish identifiers beyond the DNI (Social Security, CSV...)   | yes, since December 2026                         |
| AEPD masking, profiles, batches, readable certificate, Spanish | yes, since December 2026 (`docs/decisions/0017`) |
| Signatures, stamps, QR codes, spreadsheets, command line       | not decided                                      |
| Users, single sign-on, SharePoint, audio, video                | not planned                                      |
