"""Scores the OCR pipeline against the ground truth of the synthetic scans.

An entity fragment is COVERED when every one of its glyphs has at least 98% of its area under the
boxes the pipeline would draw: the union of the OCR word boxes of every word that a detected span
overlaps. That is the privacy metric. Reported per condition and per entity type, with the
share of box area that lands on no entity at all (over-masking).

    python score_ocr.py MANIFEST.json OCR.json SPANS.json [OUT.json]
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

N = 10
import os

# Padding around each word box, as a share of the word height (the app uses the same rule).
PAD_REL = float(os.environ.get("OCR_PAD_REL", "0.15"))


def covered_share(box, rects):
    x0, y0, x1, y1 = box
    hit = 0
    for i in range(N):
        px = x0 + (i + 0.5) * (x1 - x0) / N
        for j in range(N):
            py = y0 + (j + 0.5) * (y1 - y0) / N
            if any(r[0] <= px <= r[2] and r[1] <= py <= r[3] for r in rects):
                hit += 1
    return hit / (N * N)


def inside(c, r):
    cx, cy = (c[0] + c[2]) / 2, (c[1] + c[3]) / 2
    return r[0] <= cx <= r[2] and r[1] <= cy <= r[3]


def levenshtein(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def main(manifest_p, ocr_p, spans_p, out_p):
    manifest = json.loads(Path(manifest_p).read_text())
    ocr = json.loads(Path(ocr_p).read_text())
    spans = json.loads(Path(spans_p).read_text())
    cond = defaultdict(lambda: defaultdict(int))
    typ = defaultdict(lambda: defaultdict(int))
    for item in manifest:
        page = ocr["pages"].get(item["image"])
        if page is None:
            continue
        words = page["words"]
        rects = []
        for sp in spans.get(item["image"], []):
            for w in words:
                if w["e"] > sp["s"] and w["s"] < sp["e"]:
                    b = w["b"]
                    pad = max(2.0, PAD_REL * (b[3] - b[1]))
                    rects.append((b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad))
        # Word precision: of the words that would be masked, how many belong to a gold entity.
        boxes = []
        for e in item["entities"]:
            cs = [ch for ch in e["chars"] if ch[2] > ch[0]]
            if cs:
                boxes.append((min(ch[0] for ch in cs) - 4, min(ch[1] for ch in cs) - 6, max(ch[2] for ch in cs) + 4, max(ch[3] for ch in cs) + 6))
        masked_words = {id(w): w for sp in spans.get(item["image"], []) for w in words if w["e"] > sp["s"] and w["s"] < sp["e"]}
        c = cond[item["condition"]]
        c["area"] += len(masked_words)
        c["area_on"] += sum(any(inside(w["b"], b) for b in boxes) for w in masked_words.values())
        for e in item["entities"]:
            chars = [ch for ch in e["chars"] if ch[2] > ch[0]]
            if not chars:
                continue
            full = all(covered_share(ch, rects) >= 0.98 for ch in chars)
            # OCR accuracy on this fragment: words whose center lies in the fragment box
            fx0, fy0 = min(ch[0] for ch in chars), min(ch[1] for ch in chars)
            fx1, fy1 = max(ch[2] for ch in chars), max(ch[3] for ch in chars)
            strip = lambda s: "".join(s.split()).strip(".,;:()[]\"'")
            got = strip("".join(w["t"] for w in words if inside(w["b"], (fx0 - 8, fy0 - 8, fx1 + 8, fy1 + 8))))
            want = strip(e["text"])
            err = levenshtein(got, want)
            for bucket in (c, typ[e["type"]]):
                bucket["n"] += 1
                bucket["covered"] += full
                bucket["chars"] += len(want)
                bucket["char_err"] += min(err, len(want))
                bucket["exact"] += got == want
                # Why an entity stays visible: the OCR misread it, or it was read right and the
                # detector still missed it (a limit of detection that digital text has too).
                bucket["miss_misread"] += (not full) and got != want
                bucket["miss_detector"] += (not full) and got == want
    def row(b):
        n = b["n"] or 1
        return {"fragments": b["n"], "covered": b["covered"] / n, "ocr_exact": b["exact"] / n, "char_error_rate": b["char_err"] / max(b["chars"], 1), "missed_after_misread": b["miss_misread"] / n, "missed_by_detector": b["miss_detector"] / n}
    report = {"conditions": {k: {**row(v), "word_precision": v["area_on"] / max(v["area"], 1)} for k, v in sorted(cond.items())}, "types": {k: row(v) for k, v in sorted(typ.items())}}
    tot = defaultdict(int)
    for v in cond.values():
        for k in ("n", "covered", "chars", "char_err", "exact", "area", "area_on", "miss_misread", "miss_detector"):
            tot[k] += v[k]
    report["overall"] = {**row(tot), "word_precision": tot["area_on"] / max(tot["area"], 1), "mean_ms_per_page": ocr.get("meanMs")}
    print(f"{'condition':12s} {'n':>5s} {'covered':>8s} {'OCR exact':>10s} {'CER':>6s} {'word prec.':>10s} {'miss: OCR':>10s} {'miss: det.':>10s}")
    for k, v in report["conditions"].items():
        print(f"{k:12s} {v['fragments']:5d} {100*v['covered']:7.1f}% {100*v['ocr_exact']:9.1f}% {100*v['char_error_rate']:5.1f}% {100*v['word_precision']:9.1f}% {100*v['missed_after_misread']:9.1f}% {100*v['missed_by_detector']:9.1f}%")
    o = report["overall"]
    print(f"{'ALL':12s} {o['fragments']:5d} {100*o['covered']:7.1f}% {100*o['ocr_exact']:9.1f}% {100*o['char_error_rate']:5.1f}% {100*o['word_precision']:9.1f}% {100*o['missed_after_misread']:9.1f}% {100*o['missed_by_detector']:9.1f}%   {o['mean_ms_per_page']:.0f} ms/page")
    print("by type (covered / OCR exact):", {k: f"{100*v['covered']:.0f}/{100*v['ocr_exact']:.0f}" for k, v in report["types"].items()})
    if out_p:
        Path(out_p).write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    main(*sys.argv[1:4], sys.argv[4] if len(sys.argv) > 4 else None)
