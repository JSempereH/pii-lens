# 0014 PDF review view: boxes the user can see and edit

Date: 2026-11-25
Status: accepted

## Context

For a PDF the findings were only visible as text next to a preview image made after export. A box that
took too many words could not be corrected, and there was no way to see why a rule fired.

## Decision

1. **The viewer draws the same boxes the export draws.** `boxesForRange` (src/core/pdf/overlay.ts) calls
   `rectsForRanges`, so what is shown is what is blacked out, padding and word widening included. OCR pages
   use the same OCR boxes as the export.
2. **A box that is moved or resized is turned back into text** by `rangeUnderRect`: a character counts when its
   centre lies inside the box, and the result is widened to whole words, as the export does. Boxes built
   from a finding carry one character of padding per side, which is taken off first (`inset`), so that
   dragging an edge to a letter selects that letter and not its neighbour. The covered text is shown
   while dragging.
3. **Edits are stored as events** (`SpanEdit`: reject, set, add), by the range the user saw, and applied after
   detection, review and allowlist. They survive the language model finishing late. A changed box becomes a
   `manual` span, which outranks every detector in the merge, and keeps `adjustedFrom` so the reason can
   still be shown. Nothing about the edit is sent anywhere; the audit report only has offsets, as before.
4. **The reason** comes from `explainSpan`: rule id and what the rule checks (docs/rules.md), the language
   model, the user list, or the user's own change.

## Limits

- Pages with no text layer and no OCR cannot get a box: a box needs text under it to become a range.
- A box that spans several lines selects everything between its first and last character, like a text
  selection.
- Boxes are in PDF space, so they follow zoom and page rotation, but the viewer scales pages to the column width.
