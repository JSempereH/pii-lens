# 0010 PDF box geometry, and why the output stays an image

Date: 2026-11-09
Status: accepted

## Context

Two concerns about PDF redaction (ADR 0007): the boxes are placed from estimated positions, and the
output is an image, which loses text selection, search, accessibility and file size.

## Decision 1: learn character widths from the document

A PDF text item gives a string's start and total width, not each character's position. The old code
guessed the position inside the item with Helvetica proportions. Measured against MuPDF's glyph boxes on 7,572
entity occurrences in 15 synthetic layouts (`eval/pdf-boxes/README.md`), 1.7% had at least one glyph not
fully covered, up to 8.5% for Courier.

The new code learns the width of every character from the document (`src/core/pdf/widths.ts`): each item gives its
total width, so items of one font are sums of character widths, and a weighted ridge regression toward a
sans, serif or monospace prior (pdf.js reports which) recovers them. Lines with many spaces are down-weighted,
because justified text stretches spaces, and every run gets its own space width. Learned widths are bounded
to 1.6 times the prior either way, because a rare character was once fitted to 0.04 em. Result: 100% of
the 7,572 occurrences fully covered.

The padding of one average character per side stays: halving it dropped coverage to 96.6%.

## Decision 2: keep the output as a page image

Alternatives investigated:

1. **Image only (current).** Nothing underneath a box can be recovered, whatever the PDF structure, and the
   verification (no text items, no metadata) is simple. Costs: larger files, no selection or search, no
   accessibility, softer text.
2. **Image plus an invisible text layer** for the words that were not masked. It would restore search and selection.
   It would expose nothing the page does not show, but it would replace the simple invariant "no text
   at all" by "no masked value in the text", a weaker and easier to get wrong check. Not done now.
   It is the most promising improvement if users ask for searchable output.
3. **True redaction** (editing content streams and removing the glyphs, keeping vector text and small files).
   mupdf.js exposes `applyRedactions` but is [dual licensed AGPL or commercial](https://mupdfjs.readthedocs.io/en/latest/how-to-guide/annotations/redactions/index.html),
   which would constrain this project's EUPL licence and any commercial use. EmbedPDF's
   [PDFium build](https://www.jsdelivr.com/package/npm/@embedpdf/pdfium) is MIT with PDFium under Apache 2.0 and advertises
   true redaction, but we found no independent verification of what its output retains, and a wrong
   removal (text under a box that is still extractable, hidden layers, annotations, embedded files) is the
   classic failure of redaction tools. Adopting it would need our own leak test suite first.

Rasterizing stays the default because its failure mode is visible (a box in the wrong place shows in the
preview) while a failed text removal is invisible.

## Consequences

- Box placement is still an estimate. The remaining risk is formats the benchmark does not cover (see its README).
- The PDF limit shown in the app and in `docs/limitations.md` is reworded, not removed.
