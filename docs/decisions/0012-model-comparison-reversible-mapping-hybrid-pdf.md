# 0012 Smaller models, rules first, reversible mapping, hybrid PDF

Date: 2026-11-10
Status: accepted

## Context

A review of similar tools (`docs/similar-tools.md`) produced four candidates. Two are measurements and two
are features. All four were carried out.

## Decision 1: keep the current model

newmean-pii-small and Rampart were run through the same harness on the same 1,500 test documents. Character
recall was 87.9% and 82.8% against 97.4% (`eval/comparison/README.md`). Part of the gap is label definitions
(our data counts places and organizations; Rampart has no organization label), but person recall, which has no
such mismatch, was also lower (89.4% and 93.3% against 99.6%). The download savings (7 and 15 MB against 138 MB)
do not justify that recall loss for a tool that puts recall first. Revisit if a smaller model is measured to
match on our data, or when an independent real-data test set exists.

> Update, 2026-11-23: re-measured on three independent corpora (`eval/external/README.md`). newmean is
> still worse. Rampart is complementary rather than a replacement: alone it loses recall on two of
> three corpora, but the union of both models masks 2 to 9 points more characters, at a cost in
> precision. Decision unchanged here; the union was built afterwards and then removed, see [0013](0013-second-model.md).

## Decision 2: do not run the rules first

Hiding validated values from the model made it 21% faster and 0.7 points more precise, and cost 0.3 points of
recall (2.8 on uppercase text). Recall wins. The harness keeps the option (`EVAL_PREMASK=1`) so it can be
re-measured.

## Decision 3: a reversible mapping, in memory only

The tags `[PERSON_1]` and the substitutes are already deterministic per value, so a mapping from placeholder to
original needs no new state in the masking code (`src/core/mask/mapping.ts`). It is built from the masked
segments, kept in React state, never written to storage, and offered as a download that is labeled as holding
the original data. Replacement is a single pass, longest placeholder first, and a letter or digit next to a
match prevents partial hits, so a restored value is never replaced again and a fake "Lia" is not found inside
"Julia". Types masked with a bar or asterisks cannot be reversed and are left out. The panel and
`docs/limitations.md` say the masked text is pseudonymized, not anonymous.

Not done on purpose: persistent storage (localStorage or IndexedDB). It would keep the original values on
the device across sessions without the user asking, which is a worse default than a file the user chooses
to keep.

## Decision 4: hybrid PDF export, opt-in, with a safe fallback

Image-only stays the default because it is the only output whose text layer is provably empty. The checkbox
copies pages that were analysed and have no finding, which gives a smaller file and the original look, at the
price of leaving selectable text for whatever the detectors missed. A page nobody could read (no text layer
and not OCR-read) is never kept.

There is no PDF library in the project, so `src/core/pdf/copy.ts` reads the file itself: classic and stream
cross-reference tables, object streams with PNG predictors, the page tree with inherited attributes. It copies
the objects a page needs to draw (resources and contents, shared between pages so a font is written once) and
nothing else: no `/Parent`, annotations, document metadata, structure tree or private data. It refuses
encryption, filters other than Flate on structural streams, a missing page size, and resources that point into
the page tree. Any refusal makes the export rebuild every page as an image and says why.

The output is checked, not trusted: same page count, no document metadata, rebuilt pages have no text, copied
pages carry exactly the text of the original page, and no masked value occurs on a copied page (a value masked
on one page and left in plain text on another is a failure, and the download is disabled).

Verified with synthetic files from our own generator (classic and compressed layouts), from MuPDF with embedded
fonts and object streams, and in the production build in Chromium. Not verified: a corpus of real documents.
