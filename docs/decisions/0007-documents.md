# 0007 DOCX and PDF redaction

Date: 2026-11-08
Status: accepted

## Context

Real documents leak through places the visible text does not show: metadata, tracked
deletions, comments, link targets and thumbnails. "Redaction" that only draws over text, or
hides it, is not redaction.

## Decision

**DOCX** (`src/core/docx/`, `fflate` for the zip, the browser's XML parser) is edited in place:

- Text is read per paragraph and mapped back to individual `<w:t>` runs, so a value split by
  formatting is replaced exactly and formatting is kept. Headers, footers, footnotes,
  endnotes, comments and text boxes are included.
- Tracked deletions are **removed** (not masked), author, initials, date and tooltip attributes
  are stripped, core and app properties and custom properties are blanked, the list of editors
  is cleared, and the page thumbnail (a picture of page one) is deleted.
- External link targets that contain a masked value or any non-URL personal value (for example
  a `mailto:`) are replaced.
- Embedded images, embedded objects and custom XML are **not** analysed. They are listed in
  the notices shown before export.
- After writing, the output zip is read back and every masked value is searched for in all
  text parts, metadata and relationships. The download is disabled if one is found.
- Inputs are limited (50 MB, 5,000 entries, 300 MB uncompressed) against zip bombs.

**PDF** (`src/core/pdf/`, pdf.js to read and render, no PDF writing library) is redacted by
**rasterizing**: every page is rendered, black boxes are drawn on the pixels, and a new PDF is
written containing only JPEG images and a producer string. This is the only approach that can
be verified from the browser: the output has no text layer and no document metadata, which the
app checks by loading the output again with pdf.js.

- Boxes come from estimated character positions, because pdf.js gives a start, direction and
  width per text item, not per character. Positions use Helvetica glyph proportions, ranges are
  widened to whole words inside an item, and each box is padded by a character. A first version
  with equal character widths left the last digit of an IBAN visible in a visual review, which
  is why the estimate, the padding and the page preview exist. The UI shows the redacted pages
  and asks the user to check them.
- No OCR: pages without a text layer are reported and not analysed. (Superseded by ADR 0011.)
- Output size grows (images) and text is no longer selectable. That is the price of certainty.

## Alternatives rejected

- Drawing rectangles over the original page and keeping the content stream: the text stays
  extractable. This is the classic redaction failure.
- A PDF library that edits content streams: removing glyphs reliably across fonts and
  encodings is a large problem and cannot be checked from the output as simply.

## Limits

- Fonts and layouts that differ strongly from Helvetica proportions may need more padding than
  we give. Rotated text is handled by rotating the box with the text.
- Form fields, annotations and text inside images are not analysed in either format. (For PDF form
  fields and annotations, superseded: their drawn text is now read, and a finding covers the field.)
- Passwords and encrypted files are rejected, not handled.
