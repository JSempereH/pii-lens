# Limitations

PII Lens is a detection and redaction **aid**. This page lists what it does not do, what it does
badly, and what it cannot promise. Numbers refer to [docs/results.md](results.md), which are
measured on synthetic data and should be read as comparisons, not as real-world accuracy.

## It is not anonymization

- Automated detection misses things. A clean result does **not** mean a text is free of personal data.
- Pseudonymized data is still personal data under the GDPR (recital 26). That includes substitutes,
  tags that keep numbering, and hashed values. Anonymization is a property of a dataset and its
  context, not of a tool, and it depends on what else could be known about the people involved.
- The re-identification check is a checklist, not a probability. It cannot compute k-anonymity from one
  document.
- Nothing here is legal advice and nothing here is "GDPR compliant".

## What is detected, and what is not

- **Rules** (emails, URLs, IPs, IBANs, cards, Spanish and German IDs, phones for ES, DE, UK, US and
  international `+` numbers, dates in EN, ES, DE, FR, French national phone numbers, postal codes) are exact for the formats they
  cover and silent for everything else, with a few context rules (a number after "phone", an identifier
  after "passport no."). Italian, Portuguese and other formats are not recognized.
- **Names, organizations and places** need the optional language model. It is probabilistic, trained on
  news text, and works on ten languages. In our evaluation it found about 99% of properly capitalized
  synthetic names, and for all-lowercase or all-uppercase text it reads each word in Title Case, which
  recovered most of what it missed on synthetic text but is unmeasured on real text. It misses some names
  and mislabels others.
- **Street addresses** are only partly found (often the street name or the postal code, not the whole
  address).
- **Scanned pages and photos** are read with OCR (`docs/decisions/0011`). OCR misreads characters, so some
  values are missed or boxed wrongly: on synthetic scans 91.9% of entities were fully covered, against 94.2%
  with a perfect reader. Photos taken at an angle, handwriting, stamps, tables and columns were not
  measured. It is slow in a browser, about 11 to 16 seconds for a dense A4 page. Check the result by eye.
- **Pictures inside PDF pages that have text** (a scan with a digital stamp, a photo of an identity card in
  a report) are read with OCR when together they cover 4% of the page or more and the text layer does not
  already lie over them. Smaller pictures are not read, and neither are drawings made of lines (text turned
  into outlines). Each such page takes as long as a scanned one. Handwriting is not read. Filled-in form
  fields and annotations are read from the text their appearance draws, and a finding in one covers the
  whole field. Text a field shows only when clicked, and attached files, are not read.
- **Context is not understood.** A rare disease or job title next to a small town can identify someone
  with no name in sight. The tool does not know.
- **Languages** outside the model's ten and scripts it was not trained on are likely to be missed.

## Masking

- Tags such as `[PERSON_1]` keep repetition visible, which is useful and also a linkage signal.
- Asterisks keep the length (and optionally the last characters) of what they hide.
- Substitutes are readable fakes. Formats stay valid, so a fake IBAN or card number passes a checksum
  and could, by chance, be real. Written-out dates and custom terms fall back to tags.
- **Repeats.** A value found once is masked in its other mentions too (across a line break, in capitals,
  without accents). Values the model finds are only repeated when they have several words and start and
  end with a capital letter, because it also marks nouns such as "the patient". On 48 clinical letters
  this raised character recall from 90.8% to 91.3% and lowered precision from 58.2% to 57.9%. A single
  surname on its own ("García" after "María García López") is not looked for.
- **AEPD style** keeps four digits of a DNI, NIE or Spanish passport. Next to a name that still identifies a
  person. In PDFs and images the whole number is covered instead. Foreign documents get a bar.
- **Profiles** can leave types readable ("Publish" leaves organizations). They are counted as left visible.
- **Batches** (desktop app) have no page view, and the certificate is a record that is not signed.
- Review decisions apply to a value everywhere in the document, not to one occurrence.
- **Restoring after an AI chat** works for tags and substitutes only. Text that goes through a chat tool
  with those placeholders is pseudonymized data, not anonymous: this page can reverse it. The mapping
  lives in memory and is gone when the tab closes, unless you download it; that file holds the original
  values. A chat tool may rewrite a placeholder (translate it, change its case or number it again), and
  then it is not restored and the panel lists it. Two spellings of one value share one tag and come back
  as the first spelling seen.

## Documents

- **DOCX:** masked text, tracked deletions, metadata, comment authors, link targets, field instructions,
  alt text of pictures and the thumbnail are handled, then the output is read back and checked. Embedded
  images, embedded objects, charts, SmartArt diagrams, building blocks and custom XML parts are kept
  untouched and listed as a warning.
- **PDF:** every page is rasterized, so the file grows and loses its text layer (no selection, search or
  accessibility). The boxes use the position of every character, read from the drawing instructions pdf.js
  runs (kerning, spacing, scaling and rotation included). Where a text item cannot be matched to them, the
  positions are estimated from character widths and the box gets a wider margin. On 7,281 synthetic cases
  in 15 layouts every glyph was covered (`eval/pdf-boxes/README.md`), and on the 26 synthetic PDFs of the
  test suite, checked on the rendered output, no pixel of a value survived (`make pdf-visual`). That is
  not a guarantee: Word, LibreOffice (we could not run it on the test machine), InDesign, Type 3 fonts, right-to-left and vertical text were not
  measured. Boxes are widened to whole words. They stop short of the next word when positions are known,
  but text at an angle or lines set very close together can still lose part of a neighbour. The app shows the redacted pages so you can check them, and
  you should. Why the output is not an editable or searchable PDF: `docs/decisions/0010`.
- **PDF, keeping pages unchanged (optional, off by default):** pages that were analysed and have no finding
  can be copied as they were. They keep their selectable text, so whatever the detectors missed on them
  can still be copied, and the page images the app shows only cover the rebuilt pages. The copier is our
  own small reader (`docs/decisions/0012`): it copies only what a page needs to draw, drops annotations,
  document metadata and private data, and falls back to rebuilding every page as an image when it cannot
  read the structure (encryption, unusual filters, a missing page size). It was checked with files from
  three PDF producers, not with a corpus of real documents.
- **Letter-spaced text** (headings or letterheads with wide character spacing) is read by pdf.js as single
  characters separated by spaces. The app joins them back into words, and finds the word breaks where
  the page draws its spaces or places each word on its own (checked with Chromium and Typst output). A
  producer that does neither leaves the words run together, and a value written that way may be missed.
- **A value broken over two lines** (at a space, or inside the value as narrow table cells do) is looked
  for with the line break read as a space and as nothing. Where the break was really between two words,
  the box can also cover the last word of the line before ("to" before an email at the start of a line).
- Encrypted or damaged files are rejected. Very large files are limited (DOCX 50 MB, PDF 100 MB and 400
  pages) because everything happens in browser memory.

## The model layer

- Trained on news corpora with research oriented licenses. Domain shift to emails, contracts or medical
  notes is expected and only partly measured (`eval/external/README.md`).
- The int8 build is used. Against fp16 and fp32 we measured no difference on our data, but our data is
  narrow.
- Threshold calibration gives a statement about the miss rate **under exchangeability** (new text that
  looks like the calibration text). It does not transfer to other kinds of text, and it cannot help with
  entities the model scores at zero.
- **Forms**: the 138 MB model can take the label on the next line for part of a name ("Ana Ruiz", then "Domicilio:").
  Known labels in front of a colon are given back (`src/core/ner/form-labels.ts`); one that is not in that list, or
  has no colon after it, can still be covered. Nothing is left visible by this; the output just loses the label.
- **The larger model in the browser** is slow (12 to 20 s for 2,600 characters on a laptop), takes a 411 MB download
  and up to 1.7 GB of memory, and was only tried in Chromium. Its file is published by a third party and pinned by hash.
- Single-threaded WASM: a long document takes seconds the first time. Edits after that are cheap
  (`docs/performance.md`).

## Privacy of the tool itself

- Your text stays in the tab. **But** loading the page lets the host see your IP address, and turning on
  the model lets Hugging Face (and its CDN) see your IP address and that you downloaded that model. They
  never see your text.
- Browser extensions with page access can read the page. A compromised device or browser defeats any
  client-side tool.
- Downloaded files and the clipboard leave the page by design.
- Supply chain: the model files are pinned by commit and checked by SHA-256 before use. npm dependencies
  are locked and listed in [third-party.md](third-party.md), but a malicious dependency update is a
  general risk of any web project.

## Quality gaps we know about

- Tested in Chromium only. Other browsers are expected to work but are not covered by tests.
- Accessibility follows semantic HTML, labels and live regions. It has not been audited with a screen
  reader or by disabled users.
- The evaluation data is synthetic and was written by the same author as the rules, which flatters the rules. Independent synthetic data gives a harsher view (see "Independent data"
  below and `eval/external/README.md`). No licensed real documents were used.
- Very long texts: the two live panels draw the first 30,000 characters and offer "Show more". Drawing
  every highlighted value of a 137,000 character text took about 1.7 s in Chromium, against about 0.5 s
  for the prefix. The analysis, Copy and the downloads always cover the whole text. Typing or pasting
  that much text into the box already costs the browser about 1.6 s on its own (measured with a bare
  textarea in headless Chromium, one machine).

## Independent data

A second model (Rampart) was tried and removed (`docs/decisions/0013-second-model.md`): it raised
recall and lowered precision more than it was worth. The figures below are for DistilBERT with the rules.

On two third-party synthetic datasets (Nemotron-PII and Gretel, English), rules plus model masked 90.5 %
and 87.2 % of the characters of the labels PII Lens claims to detect, on documents that were not used to
write the rules, against 97 % on our own synthetic set. The first round was 87 % and 82 %: it exposed
three gaps (card numbers that fail Luhn, US social security numbers, postal codes), which the rules now
cover. What is still weak: company names (66 % and 77 %), street addresses (about 66 %), postal codes
with nothing around them (about 70 %), and the many label types outside our scope (occupation, gender,
religion, passwords, API keys, health plan numbers...), which are almost never masked and which the tool
does not claim to find. On synthetic German, English and French clinical letters (MultiGraSCCo, 189
documents) the same configuration masked 85 % of the characters (English 87 %, French 84 %, German
83 %), and dates were the biggest gap: partial dates such as `11/28`, a bare year or `04/2018` are not
matched by design. Precision is lower: 63 to 80 % of the masked entities overlap an annotation of the same type, and most of the rest are model false positives, mostly organizations (generic nouns, form labels, short abbreviations, clinical words), which a stricter threshold does not remove. No independent data covers Spanish. Details and caveats: `eval/external/README.md`.
