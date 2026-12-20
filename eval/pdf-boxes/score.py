"""Compares the rectangles the redaction code draws with MuPDF's real glyph boxes.

For every entity occurrence MuPDF finds: coverage is the share of each glyph box covered by
the drawn rectangles. The figure that matters is the share of occurrences where EVERY glyph
is covered at least 98% ("fully covered"). Excess is how much wider than the entity the black
box is, in average characters.

    python score.py TRUTH_DIR BOXES.json [OUT.json]
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path


def inter(a, b):
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    return max(w, 0) * max(h, 0)


def covered_area(box, rects):
    """Area of `box` covered by the union of `rects` (rects are few and may overlap: sample a grid)."""
    n = 12
    x0, y0, x1, y1 = box
    hit = 0
    for i in range(n):
        for j in range(n):
            px = x0 + (i + 0.5) * (x1 - x0) / n
            py = y0 + (j + 0.5) * (y1 - y0) / n
            if any(r[0] <= px <= r[2] and r[1] <= py <= r[3] for r in rects):
                hit += 1
    return hit / (n * n)


def main(truth_dir: Path, boxes_path: Path, out_path: Path | None) -> None:
    boxes = json.loads(boxes_path.read_text())
    by_config = defaultdict(lambda: {"n": 0, "full": 0, "unmatched": 0, "min_cov": [], "excess": [], "worst": []})
    for file, rows in boxes.items():
        name = file.removesuffix(".pdf")
        truth = json.loads((truth_dir / f"{name}.truth.json").read_text())["entities"]
        acc = by_config[name]
        seen = set()
        for e in truth:
            key = (e["page"], e["text"], tuple(round(v) for v in e["rect"]))
            if key in seen:
                continue
            seen.add(key)
            H = e["page_height"]
            # MuPDF is top-left origin, the app is PDF user space (bottom-left).
            tr = [e["rect"][0], H - e["rect"][3], e["rect"][2], H - e["rect"][1]]
            cx, cy = (tr[0] + tr[2]) / 2, (tr[1] + tr[3]) / 2
            cands = []
            for row in rows:
                if row["text"] != e["text"]:
                    continue
                rs = [(r["x0"], r["y0"], r["x1"], r["y1"]) for r in row["rects"] if r["page"] == e["page"]]
                if any(r[0] <= cx <= r[2] and r[1] <= cy <= r[3] for r in rs):
                    cands.append(rs)
            acc["n"] += 1
            if not cands:
                acc["unmatched"] += 1
                acc["min_cov"].append(0.0)
                continue
            rs = cands[0]
            chars = [(c[0], H - c[3], c[2], H - c[1]) for c in e["chars"] if c[2] > c[0]]
            covs = [covered_area(c, rs) for c in chars] or [0.0]
            avg_char = (tr[2] - tr[0]) / max(len(e["text"]), 1)
            width = max(r[2] for r in rs) - min(r[0] for r in rs)
            acc["min_cov"].append(min(covs))
            acc["excess"].append((width - (tr[2] - tr[0])) / avg_char)
            if min(covs) >= 0.98:
                acc["full"] += 1
            else:
                acc["worst"].append((round(min(covs), 2), e["text"]))
    report = {}
    print(f"{'config':22s} {'n':>5s} {'fully covered':>14s} {'unmatched':>9s} {'worst glyph cov':>16s} {'excess (chars)':>15s}")
    tot = [0, 0]
    for name, a in sorted(by_config.items()):
        n = a["n"]
        worst = min(a["min_cov"]) if a["min_cov"] else 0
        ex = sum(a["excess"]) / len(a["excess"]) if a["excess"] else 0
        print(f"{name:22s} {n:5d} {100*a['full']/n:13.1f}% {a['unmatched']:9d} {worst:16.2f} {ex:15.1f}")
        report[name] = {"n": n, "fully_covered": a["full"] / n, "unmatched": a["unmatched"], "worst_glyph_coverage": worst, "mean_excess_chars": ex, "examples_not_covered": a["worst"][:5]}
        tot[0] += n
        tot[1] += a["full"]
    print(f"{'ALL':22s} {tot[0]:5d} {100*tot[1]/tot[0]:13.1f}%")
    if out_path:
        out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]) if len(sys.argv) > 3 else None)
