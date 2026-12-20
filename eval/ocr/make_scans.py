"""Builds synthetic scanned pages with known entity positions, to measure OCR.

Pages come from the evaluation dataset (synthetic, no real person's data), laid out by
ReportLab and rasterized by MuPDF, then degraded like a scan: blur, noise, uneven light, JPEG
compression, low resolution, skew. MuPDF's glyph boxes, carried through the same geometry,
are the ground truth for where every entity is. MuPDF is only a measuring instrument here.

    python make_scans.py ../data/test.jsonl OUT_DIR [pages_per_condition]
"""

from __future__ import annotations

import io
import json
import math
import random
import sys
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pdf-boxes"))
import numpy as np  # noqa: E402
import pymupdf  # noqa: E402
from make_pdfs import build, truth  # noqa: E402
from PIL import Image, ImageEnhance, ImageFilter  # noqa: E402

# name, dpi, blur radius, noise sigma, jpeg quality, rotation degrees, contrast, speckle
CONDITIONS = [
    ("clean300", 300, 0.0, 0, 0, 0.0, 1.0, 0.0),
    ("scan200", 200, 0.6, 8, 0, 0.0, 1.0, 0.0),
    ("low150", 150, 0.8, 10, 0, 0.0, 1.0, 0.0),
    ("skew200", 200, 0.6, 8, 0, 1.5, 1.0, 0.0),
    ("jpeg150", 150, 0.5, 6, 35, 0.0, 1.0, 0.0),
    ("dark200", 200, 0.7, 10, 0, 0.0, 0.6, 0.003),
]
# (font config from make_pdfs.CONFIGS) alternating per page for variety
FONTS = [
    ("helvetica", "Helvetica", 11, 0, 0, 100),
    ("times", "Times-Roman", 11, 0, 0, 100),
]


def rotate_point(x: float, y: float, w: int, h: int, deg: float) -> tuple[float, float]:
    """Where a point goes under PIL's rotate(deg, expand=True) (counter-clockwise on screen)."""
    t = math.radians(deg)
    cx, cy = w / 2, h / 2
    nw = abs(w * math.cos(t)) + abs(h * math.sin(t))
    nh = abs(w * math.sin(t)) + abs(h * math.cos(t))
    dx, dy = x - cx, y - cy
    rx = dx * math.cos(t) + dy * math.sin(t)
    ry = -dx * math.sin(t) + dy * math.cos(t)
    return nw / 2 + rx, nh / 2 + ry


def degrade(img: Image.Image, blur: float, sigma: float, quality: int, rot: float, contrast: float, speckle: float, rng: random.Random) -> Image.Image:
    img = img.convert("L")
    if rot:
        img = img.rotate(rot, expand=True, fillcolor=255, resample=Image.BICUBIC)
    if blur:
        img = img.filter(ImageFilter.GaussianBlur(blur))
    a = np.asarray(img, dtype=np.float32)
    nrng = np.random.default_rng(rng.randrange(1 << 30))
    if contrast != 1.0:
        a = 255 - (255 - a) * contrast
        a = a * 0.9
    if sigma:
        a += nrng.normal(0, sigma, a.shape)
    # uneven illumination: a smooth gradient across the page
    h, w = a.shape
    grad = np.linspace(0.92, 1.0, w, dtype=np.float32)[None, :] * np.linspace(0.96, 1.0, h, dtype=np.float32)[:, None]
    a = a * grad
    if speckle:
        mask = nrng.random(a.shape) < speckle
        a[mask] = nrng.choice([0, 255], mask.sum())
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    if quality:
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=quality)
        img = Image.open(io.BytesIO(buf.getvalue())).convert("L")
    return img


def main(src: Path, out: Path, per: int) -> None:
    out.mkdir(parents=True, exist_ok=True)
    rng = random.Random(7)
    docs = [json.loads(l) for l in src.read_text(encoding="utf-8").splitlines()]
    pool = [d for d in docs if d["case"] == "orig" and len(d["text"]) < 900]
    by_lang: dict[str, list[dict]] = {}
    for d in pool:
        by_lang.setdefault(d["lang"], []).append(d)
    langs = sorted(by_lang)
    manifest = []
    oracle: dict[str, dict] = {}
    for cname, dpi, blur, sigma, quality, rot, contrast, speckle in CONDITIONS:
        picked = [by_lang[langs[i % len(langs)]][i // len(langs)] for i in range(per)]
        for i, d in enumerate(picked):
            font = FONTS[i % len(FONTS)]
            tmp = out / "_tmp.pdf"
            build([d], font, tmp)
            tr = truth(tmp, [d])["entities"]
            page = pymupdf.open(tmp)[0]
            pix = page.get_pixmap(dpi=dpi)
            img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            k = dpi / 72
            w, h = img.size
            img = degrade(img, blur, sigma, quality, rot, contrast, speckle, rng)
            name = f"{cname}_{i:02d}"
            ext = "jpg" if quality else "png"
            img.save(out / f"{name}.{ext}", **({"quality": 90} if quality else {}))
            ents = []
            for e in tr:
                chars = []
                for c, base, size, letter in zip(e["chars"], e["baselines"], e["sizes"], e["letters"]):
                    if letter.strip() == "":
                        continue  # a space has no ink, so nothing there can be read
                    # Ink band of capitals and digits: from the cap height down to the baseline.
                    # MuPDF's own char box runs from ascender to descender and is much taller
                    # than any ink, which would make a tight OCR box look like a miss.
                    # The advance box is a little wider than the ink of the glyph.
                    inset = 0.12 * (c[2] - c[0])
                    x0, x1 = (c[0] + inset) * k, (c[2] - inset) * k
                    y0, y1 = (base - 0.72 * size) * k, base * k
                    if rot:
                        pts = [rotate_point(x, y, w, h, rot) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
                        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
                        x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
                    chars.append([x0, y0, x1, y1])
                if chars:
                    ents.append({"text": e["text"], "type": e["type"], "chars": chars})
            # "Perfect OCR": MuPDF's own words and boxes, carried through the same geometry. Running
            # the same detector and scorer on it gives the ceiling of the pipeline, so that what
            # real OCR loses can be told apart from what detection loses on digital text.
            lines: dict[tuple[int, int], list] = {}
            for wd in page.get_text("words"):
                lines.setdefault((wd[5], wd[6]), []).append(wd)
            otext, owords = "", []
            for key in sorted(lines, key=lambda kk: (min(x[1] for x in lines[kk]), kk)):
                first = True
                for wd in sorted(lines[key], key=lambda x: x[0]):
                    x0, y0, x1, y1 = (v * k for v in wd[:4])
                    if rot:
                        pts = [rotate_point(x, y, w, h, rot) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
                        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
                        x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
                    if not first:
                        otext += " "
                    first = False
                    owords.append({"s": len(otext), "e": len(otext) + len(wd[4]), "t": wd[4], "c": 100, "b": [x0, y0, x1, y1]})
                    otext += wd[4]
                otext += "\n"
            oracle[f"{name}.{ext}"] = {"text": otext, "words": owords, "ms": 0}
            manifest.append({"image": f"{name}.{ext}", "condition": cname, "dpi": dpi, "lang": d["lang"], "font": font[0], "doc": d["id"], "entities": ents})
    (out / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    (out / "oracle.json").write_text(json.dumps({"config": {"oracle": True}, "meanMs": 0, "pages": oracle}), encoding="utf-8")
    (out / "_tmp.pdf").unlink(missing_ok=True)
    print(len(manifest), "pages,", sum(len(m["entities"]) for m in manifest), "entity fragments")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 24)
