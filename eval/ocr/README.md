# Measuring OCR on scanned pages

How well does the OCR path protect a scanned page? The question is not "how many characters did
the engine read right" but **how many entities end up fully under a black box**, because a half
covered IBAN still leaks.

- `make_scans.py` builds synthetic scanned pages from the evaluation dataset (no real person's data):
  144 pages in 6 conditions (clean 300 DPI, scan 200 DPI, low resolution 150 DPI, JPEG 150 DPI, skewed
  1.5 degrees, dark and low contrast with speckle), 1,662 entity fragments. MuPDF's glyph positions,
  carried through the same geometry, are the ground truth (only the band from the cap height down to
  the baseline, without spaces and with the sides trimmed by 12%, because the OCR boxes hug the ink).
  It also writes a "perfect OCR" file made from MuPDF's own words, to separate what OCR loses from what
  detection loses on digital text.
- `ocr_run.mjs` runs tesseract.js over the images (Node, one core) and writes the words and boxes.
- `../harness/ocr.eval.ts` runs the app's detectors (the OCR rules and, here, the language model) on
  that text. `score_ocr.py` draws the boxes the app would draw and scores them.

```
python -m venv eval/.venv && eval/.venv/bin/pip install -e "eval[pdf]" pillow numpy
D=$(mktemp -d); mkdir -p $D/ocr && cd $D/ocr && npm i tesseract.js@6.0.1 wasm-feature-detect@1.6.2
# tessdata_fast files, as in scripts/fetch-ocr-data.mjs, in $D/ocr/fast
eval/.venv/bin/python -I eval/ocr/make_scans.py eval/data/test.jsonl $D/scans 24
node ocr_run.mjs --manifest $D/scans/manifest.json --images $D/scans --out ocr.json --data ./fast \
  --langs multi --param thresholding_method=2
OCR_IN=ocr.json OCR_OUT=spans.json OCR_MODEL=1 npx vitest run --config eval/vitest.config.ts eval/harness/ocr.eval.ts
OCR_PAD_REL=0.2 eval/.venv/bin/python -I eval/ocr/score_ocr.py $D/scans/manifest.json ocr.json spans.json
```

## Results (`eval/results/ocr.json`)

Share of entity fragments fully covered. Time is per page in Node on one core, not a browser.

| Configuration                                     | Covered   | OCR exact | Char. error | Time    |
| ------------------------------------------------- | --------- | --------- | ----------- | ------- |
| Perfect OCR (the ceiling of this pipeline)        | 94.2%     | 100%      | 0%          | n/a     |
| tessdata_fast, language known                     | 90.3%     | 93.3%     | 2.1%        | 615 ms  |
| tessdata_best (int8), language known              | 90.3%     | 93.3%     | 2.0%        | 920 ms  |
| English data only                                 | 90.4%     | 90.6%     | 2.3%        | 627 ms  |
| Four languages at once                            | 90.9%     | 93.9%     | 1.9%        | 1036 ms |
| Page segmentation mode 6                          | 90.5%     | 93.5%     | 1.8%        | 1074 ms |
| Images enlarged 2x                                | 85.5%     | 89.3%     | 3.3%        | 1420 ms |
| Images reduced to 2/3                             | 88.9%     | 91.7%     | 1.0%        | 468 ms  |
| Known language + adaptive threshold               | 91.2%     | 94.3%     | 0.9%        | 670 ms  |
| **Four languages + adaptive threshold (shipped)** | **91.9%** | 94.8%     | 0.8%        | 1094 ms |
| Shipped, but plain rules (no OCR repairs)         | 88.4%     | 94.8%     | 0.8%        | 1094 ms |

The shipped configuration, by condition: clean 92.4%, scan 92.1%, low resolution 92.4%, JPEG 93.1%,
dark 92.1%, skewed 89.2%. By type: IBAN, ID number and person 100%, phone 100%, card 98%, IP 98%, date
95%, URL 93%, organization 90%, email 88%, address 74%.

What the gaps are: the 94.2% ceiling is below 100% because of detection, which digital text has
too (street addresses are found partially, and some entities are split by a line break that no rule
spans). The 2.3 points between the shipped configuration and the ceiling are what real OCR costs.

Tried and not shipped: a contrast stretch, a median filter and a background flattening before OCR gave
much worse coverage (35 to 47%), but tesseract returned only part of each page, which points at how the
experiment was set up and not at the idea, so it is **inconclusive**, not a verdict.

Browser speed (Chromium, headless, 8 cores): a dense A4 page at 300 DPI (52 lines) took about 16 s
with one worker. Four such pages in a scanned PDF took 44 s with three workers, about 11 s per page.

## What this does not show

- **The pages are synthetic**: clean text rendered by a library and then degraded by blur, noise, skew
  and compression. Phone photos at an angle, handwriting, stamps, tables, multi-column layouts,
  curved pages, coloured backgrounds, fax and very old scans are not measured, and real recall on
  them will be lower.
- **The text is mine**, generated for this tool, in four languages. Real documents have more
  vocabulary, abbreviations and formatting than the templates.
- **The ground truth is a convention** (the ink band and a trimmed width), because the exact ink of a
  rendered glyph is not known. A different convention would move the numbers by a point or two.
- One run, no confidence intervals: the 144 pages are not independent draws.
