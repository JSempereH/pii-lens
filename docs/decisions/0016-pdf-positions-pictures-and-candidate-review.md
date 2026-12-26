# 0016 Exact PDF positions, pictures, repeats and candidate review

Date: 2026-12-22
Status: accepted

## Context

A set of deliberately difficult PDFs, checked pixel by pixel on the redacted output, showed values that
stayed readable in files the app reported as verified:

- a scan with one line of digital text on it (a registry stamp, a signature footer) counted as a page
  with text, so the scan was never read, and the same for a photo of a document inside a report;
- scanned pages with `/Rotate` or a crop box away from the origin were read, but the boxes landed in the
  wrong place;
- identity numbers with dots (`12.345.678-Z`) and phones with typographic hyphens were not found;
- one scanned page in a PDF switched off the repair of values broken over two lines for every page.

Boxes also covered part of the neighbouring words, because positions were estimated from character
widths and padded by a whole character.

## Decision

- **Positions are read from the drawing instructions** (`src/core/pdf/glyphs.ts`). The pdf.js operator
  list is replayed with its matrices, spacing, kerning and form XObjects, and each text item is matched to
  the glyphs it came from. The box ends inside the gap to the next word. An item that cannot be matched
  keeps the earlier estimate and its wider margin, so an unknown case covers more, not less.
- **OCR boxes go through the page's viewport matrix**, which includes rotation and crop box.
- **Large pictures on pages with text are read with OCR** (`src/core/pdf/images.ts`): 4% of the page or
  more in total, with little of the text layer over them. OCR words that the text layer already has are
  dropped. If they cannot be read, the notice says so and the page is never copied unchanged.
- **Both sets of layout repairs run on a PDF that mixes scanned and digital pages.**
- **Repeats** (`src/core/repeats.ts`): a value found once is masked in all its mentions. Repeating
  everything the models found cost 2 points of character precision on 48 clinical letters, because they
  also mark nouns such as "der Patient"; limited to several words with capitals at both ends it gives the
  same gain (recall 90.8% to 91.3%) for 0.3 points.
- **Candidate review in the desktop app** (`src/components/CandidateReview.tsx`): counts by state and type,
  and one decision per value. What nobody reviews is masked: the panel can only make the output more
  readable when a person says so. It is shown in the desktop app only, as asked for by the author; the
  code is shared, so showing it in the browser version is one condition in `Workspace.tsx`.

## Consequences

- On the difficult set, leaks went from six files to none. Text hidden without need fell from about 6% to
  about 1% in ordinary layouts and from 19% to 0.1% with values close to their neighbours. It is still
  about 13% for text at an angle and for lines set very close together. Four scan cases and one of
  separators are now part of `make pdf-visual`.
- A page with a large picture costs one more OCR pass (seconds), even if the picture is a landscape.
- Small pictures, text drawn as outlines, handwriting and vertical writing remain uncovered.
- The box geometry now depends on the shape of pdf.js operator lists, which is not a public contract. The
  unit and visual tests would show a change, and the estimate remains as the fallback.
