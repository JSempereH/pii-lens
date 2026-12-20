"""Turns the external datasets into the JSONL our harness reads (needs pyarrow: pip install pyarrow).

    python -I eval/external/prepare.py [N_PER_DATASET]

Writes eval/data/external_<id>.jsonl (git-ignored). Each document has:
  gold  spans whose original label maps to one of our entity types (typed metrics)
  raw   every annotated span with its ORIGINAL label (per-label recall, nothing hidden)
"""

from __future__ import annotations

import ast
from collections import Counter
import json
import zipfile
import os
import random
import sys
from pathlib import Path

import pyarrow.parquet as pq

HERE = Path(__file__).resolve().parent
EVAL = HERE.parent
# The default sample is the one the rules were looked at with. EXT_SEED draws a fresh one (written as
# external_<id>_s<seed>.jsonl) to check a change on documents nobody has inspected.
SEED = int(os.environ.get("EXT_SEED", "20261123"))
SUFFIX = "" if "EXT_SEED" not in os.environ else f"_s{SEED}"

# Original label -> our entity type. A label not listed here is outside what PII Lens claims to
# detect (for example occupation, gender, religion, passwords): it stays in `raw` and is
# reported per label, but it does not count in the typed metrics.
MAP = {
    "first_name": "PERSON", "last_name": "PERSON", "name": "PERSON",
    "email": "EMAIL",
    "phone_number": "PHONE", "fax_number": "PHONE",
    "street_address": "ADDRESS", "address": "ADDRESS", "postcode": "ADDRESS", "city": "ADDRESS",
    "company_name": "ORG",
    "date_of_birth": "DATE",
    "ssn": "ID_NUMBER", "national_id": "ID_NUMBER", "tax_id": "ID_NUMBER",
    "credit_debit_card": "CREDIT_CARD", "credit_card_number": "CREDIT_CARD",
    "ipv4": "IP", "ipv6": "IP",
    "url": "URL",
    # MultiGraSCCo, PHI level (direct identifiers). NAME_TITLE (Frau, Herr, Dr.), ID (case and
    # patient numbers), AGE and PROFESSION are not mapped. The IPI level (indirect identifiers such as
    # circumstances or relative time) is out of scope and not read at all.
    "NAME_PATIENT": "PERSON", "NAME_DOCTOR": "PERSON", "NAME_RELATIVE": "PERSON", "NAME_EXT": "PERSON",
    "DATE": "DATE",
    "LOCATION_CITY": "ADDRESS", "LOCATION_STREET": "ADDRESS", "LOCATION_ZIP": "ADDRESS", "LOCATION_COUNTRY": "ADDRESS",
    "LOCATION_HOSPITAL": "ORG", "LOCATION_ORGANIZATION": "ORG",
    "CONTACT_PHONE": "PHONE", "CONTACT_FAX": "PHONE", "CONTACT_EMAIL": "EMAIL",
}


def nemotron(row: dict) -> list[dict]:
    return [{"start": s["start"], "end": s["end"], "label": s["label"]} for s in ast.literal_eval(row["spans"])]


def gretel(row: dict) -> list[dict]:
    """Gretel lists entity strings, not offsets: every occurrence of the string is a span."""
    text, out = row["text"], []
    for ent in ast.literal_eval(row["entities"]):
        value = ent["entity"]
        if not value:
            continue
        label = ent["types"][0]
        pos = text.find(value)
        while pos != -1:
            out.append({"start": pos, "end": pos + len(value), "label": label})
            pos = text.find(value, pos + len(value))
    return out


SOURCES = {
    "nemotron-pii": ("nemotron-pii", nemotron, "locale"),
    "gretel-pii-masking-en": ("gretel-pii-masking-en", gretel, None),
}


def utf16(text: str, index: int) -> int:
    """Our offsets are UTF-16 code units, the corpus uses Python code points."""
    return index + sum(1 for ch in text[:index] if ord(ch) > 0xFFFF)


def multigrascco(n: int) -> None:
    """All German, English and French PHI documents (63 each). No sampling: the corpus is small."""
    out = EVAL / "data" / f"external_multigrascco{SUFFIX}.jsonl"
    archive = zipfile.ZipFile(EVAL / ".external-data" / "multigrascco" / "MultiGraSCCo_annotations_v2.zip")
    count = 0
    with out.open("w", encoding="utf-8") as f:
        for lang in ("German", "English", "French"):
            for doc in json.loads(archive.read(f"MultiGraSCCo_v2/{lang}_PHI.json")):
                text = doc["text"]
                raw = [{"start": utf16(text, e["start"]), "end": utf16(text, e["end"]), "label": e["type"]} for e in doc["entities"]]
                gold = [{"start": s["start"], "end": s["end"], "type": MAP[s["label"]]} for s in raw if s["label"] in MAP]
                f.write(json.dumps({"id": f"{lang[:2].lower()}-{doc['filename']}", "text": text, "gold": gold, "raw": raw,
                                    "group": lang, "domain": "clinical"}, ensure_ascii=False) + "\n")
                count += 1
    print(f"multigrascco: {count} docs -> {out}")


def main() -> None:
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 1000
    rng = random.Random(SEED)
    if not SUFFIX:
        multigrascco(n)
    for name, (folder, spans_of, strat) in SOURCES.items():
        rows = pq.read_table(EVAL / ".external-data" / folder / "test.parquet").to_pylist()
        if strat:
            groups: dict[str, list[dict]] = {}
            for r in rows:
                groups.setdefault(r[strat], []).append(r)
            chosen = [r for g in groups.values() for r in rng.sample(g, n // len(groups))]
        else:
            chosen = rng.sample(rows, n)
        out = EVAL / "data" / f"external_{name}{SUFFIX}.jsonl"
        with out.open("w", encoding="utf-8") as f:
            seen: Counter = Counter()
            for r in chosen:
                # The source reuses a uid for different documents; ids must be unique for scoring.
                seen[r["uid"]] += 1
                uid = r["uid"] if seen[r["uid"]] == 1 else f"{r['uid']}#{seen[r['uid']]}"
                raw = spans_of(r)
                gold = [{"start": s["start"], "end": s["end"], "type": MAP[s["label"]]} for s in raw if s["label"] in MAP]
                f.write(json.dumps({"id": uid, "text": r["text"], "gold": gold, "raw": raw,
                                    "group": r.get(strat) if strat else "all", "domain": r.get("domain")}, ensure_ascii=False) + "\n")
        lengths = sorted(len(r["text"]) for r in chosen)
        print(f"{name}: {len(chosen)} docs, median {lengths[len(lengths)//2]} chars, max {lengths[-1]} -> {out}")


if __name__ == "__main__":
    main()
