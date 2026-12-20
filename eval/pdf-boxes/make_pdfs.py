"""Builds synthetic PDFs in several fonts and layouts, and records where MuPDF says each
entity really is. The synthetic documents come from the evaluation dataset, so no real
person's data is involved. MuPDF is used only as an independent measuring instrument.

    python make_pdfs.py ../data/test.jsonl OUT_DIR [docs_per_pdf]
"""

from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
import pymupdf  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
from reportlab.pdfbase import pdfmetrics  # noqa: E402
from reportlab.pdfbase.ttfonts import TTFont  # noqa: E402
from reportlab.pdfgen import canvas  # noqa: E402

DEJAVU = Path(__import__("os").environ.get("DEJAVU_DIR", "/usr/share/fonts/truetype/dejavu"))
pdfmetrics.registerFont(TTFont("DejaVuSans", str(DEJAVU / "DejaVuSans.ttf")))
pdfmetrics.registerFont(TTFont("DejaVuSerif", str(DEJAVU / "DejaVuSerif.ttf")))

# name, font, size, char_space, word_space, horiz_scale
CONFIGS = [
    ("helvetica", "Helvetica", 10, 0, 0, 100),
    ("helvetica-bold", "Helvetica-Bold", 10, 0, 0, 100),
    ("times", "Times-Roman", 10, 0, 0, 100),
    ("courier", "Courier", 10, 0, 0, 100),
    ("dejavu-sans", "DejaVuSans", 10, 0, 0, 100),
    ("dejavu-serif", "DejaVuSerif", 10, 0, 0, 100),
    ("helvetica-small", "Helvetica", 7, 0, 0, 100),
    ("helvetica-charspace", "Helvetica", 10, 0.8, 0, 100),
    ("times-wordspace", "Times-Roman", 10, 0, 4, 100),
    ("helvetica-condensed", "Helvetica", 10, 0, 0, 80),
    ("courier-large", "Courier", 14, 0, 0, 100),
]
WIDTH = A4[0] - 120
LEADING_K = 1.35


def wrap(text: str, font: str, size: float, cs: float, ws: float, hs: float) -> list[str]:
    def w(s: str) -> float:
        return (pdfmetrics.stringWidth(s, font, size) + cs * len(s) + ws * s.count(" ")) * hs / 100

    lines: list[str] = []
    for para in text.split("\n"):
        cur = ""
        for word in para.split(" "):
            trial = word if not cur else cur + " " + word
            if w(trial) <= WIDTH or not cur:
                cur = trial
            else:
                lines.append(cur)
                cur = word
        lines.append(cur)
    return lines


def build(docs: list[dict], cfg: tuple, out: Path) -> None:
    _, font, size, cs, ws, hs = cfg
    c = canvas.Canvas(str(out), pagesize=A4)
    for d in docs:
        t = c.beginText(60, A4[1] - 60)
        t.setFont(font, size)
        t.setLeading(size * LEADING_K)
        t.setCharSpace(cs)
        t.setWordSpace(ws)
        t.setHorizScale(hs)
        for line in wrap(d["text"], font, size, cs, ws, hs)[:70]:
            t.textLine(line)
        c.drawText(t)
        c.showPage()
    c.save()


# name, MuPDF font, alignment (0 left, 3 justified)
MUPDF_CONFIGS = [
    ("mupdf-helv-justified", "helv", 3),
    ("mupdf-times-justified", "tiro", 3),
    ("mupdf-courier", "cour", 0),
    ("mupdf-times-bold-left", "tibo", 0),
]


def build_mupdf(docs: list[dict], fontname: str, align: int, out: Path) -> None:
    """Same text laid out by MuPDF, which writes lines differently (justified lines, other splits)."""
    pdf = pymupdf.open()
    for d in docs:
        page = pdf.new_page(width=A4[0], height=A4[1])
        page.insert_textbox(pymupdf.Rect(60, 60, A4[0] - 60, A4[1] - 60), d["text"], fontsize=10, fontname=fontname, align=align)
    pdf.save(out)


def truth(pdf: Path, docs: list[dict]) -> dict:
    doc = pymupdf.open(pdf)
    entities = []
    for pno, d in enumerate(docs):
        page = doc[pno]
        seen = set()
        for g in d["gold"]:
            s = d["text"][g["start"] : g["end"]]
            if s in seen or "\n" in s or len(s) < 3:
                continue
            seen.add(s)
            for quad in page.search_for(s, quads=True):
                # One quad per line fragment: an entity wrapped over two lines gives two.
                chars, letters, bases, sizes = [], [], [], []
                for blk in page.get_text("rawdict", clip=quad.rect)["blocks"]:
                    for ln in blk.get("lines", []):
                        for sp in ln["spans"]:
                            for ch in sp["chars"]:
                                bx = ch["bbox"]
                                cx, cy = (bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2
                                if quad.rect.x0 <= cx <= quad.rect.x1 and quad.rect.y0 <= cy <= quad.rect.y1:
                                    chars.append(bx)
                                    letters.append(ch["c"])
                                    bases.append(ch["origin"][1])
                                    sizes.append(sp["size"])
                frag = "".join(letters).strip()
                if len(frag) < 2:
                    continue
                entities.append(
                    {
                        "page": pno,
                        "text": frag,
                        "type": g["type"],
                        "rect": [quad.rect.x0, quad.rect.y0, quad.rect.x1, quad.rect.y1],
                        "chars": chars,
                        "letters": letters,
                        "baselines": bases,
                        "sizes": sizes,
                        "page_height": page.rect.height,
                    }
                )
    return {"entities": entities}


if __name__ == "__main__":
    src, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    per = int(sys.argv[3]) if len(sys.argv) > 3 else 6
    out_dir.mkdir(parents=True, exist_ok=True)
    all_docs = [json.loads(l) for l in src.read_text(encoding="utf-8").splitlines()]
    # Only normally cased documents: casing is not what is measured here. Spread over languages.
    pool = [d for d in all_docs if d["case"] == "orig" and len(d["text"]) < 900]
    for cfg in CONFIGS:
        docs = pool[:per]
        pdf = out_dir / f"{cfg[0]}.pdf"
        build(docs, cfg, pdf)
        (out_dir / f"{cfg[0]}.truth.json").write_text(json.dumps(truth(pdf, docs)), encoding="utf-8")
        print(cfg[0], len(json.loads((out_dir / f"{cfg[0]}.truth.json").read_text())["entities"]), "entities")
    for name, fontname, align in MUPDF_CONFIGS:
        docs = pool[:per]
        pdf = out_dir / f"{name}.pdf"
        build_mupdf(docs, fontname, align, pdf)
        (out_dir / f"{name}.truth.json").write_text(json.dumps(truth(pdf, docs)), encoding="utf-8")
        print(name, len(json.loads((out_dir / f"{name}.truth.json").read_text())["entities"]), "entities")
