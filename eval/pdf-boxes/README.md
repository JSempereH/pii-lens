# Where do the black boxes go? Measuring PDF redaction geometry

A PDF text item tells the redaction code where a string starts and how wide it is, not where each
character is. The app works that out from the page's drawing instructions, and estimates it where it
cannot. This directory measures how good the result is,
against positions an independent library reports.

- `make_pdfs.py` builds synthetic PDFs from the evaluation dataset (no real person's data) in 15
  layouts: Helvetica, Times, Courier and DejaVu fonts, bold, small and large sizes, character and word
  spacing, condensed text, and justified text laid out by MuPDF. It also records where MuPDF says each
  entity really is, character by character. MuPDF is only the measuring instrument. It is not used by the app.
- `../harness/pdf-boxes.eval.ts` runs the app's real box code (`rectsForRanges`) on those PDFs.
- `score.py` compares the two. An entity occurrence is **fully covered** when every one of its glyphs
  has at least 98% of its area under the boxes. A single sliver of a digit left readable counts as not covered.

```
python -m venv eval/.venv && eval/.venv/bin/pip install -e "eval[pdf]"
D=$(mktemp -d)
eval/.venv/bin/python -I eval/pdf-boxes/make_pdfs.py eval/data/test.jsonl $D 40
PDFBOX_DIR=$D PDFBOX_OUT=$D/boxes.json npx vitest run --config eval/vitest.config.ts eval/harness/pdf-boxes.eval.ts
eval/.venv/bin/python -I eval/pdf-boxes/score.py $D $D/boxes.json
```

(`make_pdfs.py` needs the DejaVu TTF files: set `DEJAVU_DIR` if they are not in `/usr/share/fonts/truetype/dejavu`.)

## Result (7,572 entity occurrences, 15 layouts)

| Layout                            | Occurrences | Fully covered before | Fully covered after |
| --------------------------------- | ----------- | -------------------- | ------------------- |
| Courier 10 pt                     | 460         | 91.5%                | 100%                |
| Courier 14 pt                     | 499         | 98.6%                | 100%                |
| Times, bold, left aligned (MuPDF) | 458         | 94.3%                | 100%                |
| Times, justified (MuPDF)          | 523         | 98.1%                | 100%                |
| Helvetica, justified (MuPDF)      | 543         | 99.3%                | 100%                |
| Times 10 pt                       | 460         | 99.1%                | 100%                |
| the other nine layouts            |             | 100%                 | 100%                |
| **All**                           | **7,572**   | **98.3%**            | **100%**            |

"Before" used Helvetica proportions for every font. "After" first learned the width of each character
from the document itself (`src/core/pdf/widths.ts`): every text item gives its total width, items of one
font are sums of character widths, and a regression with a Helvetica or Times or monospace prior recovers
them. A justified line gets its own space width.

The widths are now read instead where pdf.js has them (`src/core/pdf/metrics.ts`): the operator list it
builds to draw a page has every glyph with its Unicode value and advance width, plus the character
spacing (Tc) and horizontal scaling (Tz) in force. The regression remains for characters the operator
list does not cover. On this harness both reach 100%. Reading widths without Tc first dropped the
character-spacing layout to 65.8%, which is why Tc and Tz are read as well. The difference shows on
other producers: a justified MuPDF page in an unusual serif font (Charis SIL, which pdf.js reports as
sans-serif) left the last digit of an IBAN readable with learned widths, and is covered with read ones. The page images in the app still let a person check.
Boxes keep one average character of padding on each side: halving it dropped coverage to 96.6%, so the
margin is doing real work.

Raw numbers: `eval/results/pdf-boxes.json`.

**Since December 2026 the positions are read, not estimated** (`src/core/pdf/glyphs.ts`, ADR 0016): the
operator list is replayed with its matrices, spacing and kerning, and each text item is matched to the
glyphs it came from. The one-character margin is only kept where that match fails. On this harness
(regenerated with the current dataset: 7,281 occurrences) coverage stays at 100%, and the width covered
beyond the value drops from about 2.1 characters to between 1.2 and 1.5, depending on the layout.

## Checked on rendered pages as well

`e2e/pdf-visual.spec.ts` (`make pdf-visual`) is the end-to-end counterpart: values to hide are drawn
in red, the app redacts the PDF in Chromium, and the rendered output must not keep a single red
pixel. It covers what this harness cannot: the real rasterizer and JPEG output, rotated pages and
text, crop boxes, scaled coordinate systems, and PDFs printed by Chromium (embedded subset fonts,
justified text, tables, columns). It found two bugs that this harness did not: a whitespace item
that pdf.js inserts between columns skewed the learned widths, and an IBAN wrapped over two lines
was only half detected.

A second round ran it on 18 PDFs from four more producers (ReportLab, MuPDF, Typst, fpdf2), made
with the same red and blue marking. Seven left part of a value visible, for four reasons, all fixed
since: filled-in form fields and free-text annotations were drawn but never read; a value broken
inside a word by a line end ("maria.e" / "xample@example.org", "+34" / "612 345 678") was only half
found; letter-spaced text was not recognised; and the learned widths of an unusual font put a box
one digit short. Those producers are not part of the repository's tests (they need Python
packages), but the cases they exposed are: `form-fields`, `html-break-all` and `html-letterspaced`.

## What this does not show

- **The PDFs are synthetic and generated by two libraries** (ReportLab and MuPDF). Word, LibreOffice,
  InDesign, scanners and print-to-PDF drivers write text differently: kerning pairs, per-glyph
  positioning, Type 3 fonts, text in forms, rotated or vertical text. None of these is measured here.
- **100% on these cases is not a guarantee.** Where an item cannot be matched to its glyphs the position
  is still an estimate, without kerning.
- **Scanned pages have no text** and are not covered by this harness. `eval/ocr/README.md` measures them.
