"""Runs Microsoft Presidio (default configuration) on the synthetic test split.

Separate from the main package on purpose: Presidio and spaCy are heavy, optional
dependencies, and this script only produces a predictions file that the normal metrics
code scores. Everything it reads is synthetic.

Usage (in a venv with presidio-analyzer and the spaCy models):
    python comparison/run_presidio.py data/test.jsonl results/predictions_presidio.jsonl
"""

from __future__ import annotations

import json
import sys
import time

from presidio_analyzer import AnalyzerEngine, RecognizerRegistry
from presidio_analyzer.nlp_engine import NlpEngineProvider

MODELS = {"en": "en_core_web_lg", "es": "es_core_news_lg", "fr": "fr_core_news_lg", "de": "de_core_news_lg"}

# Presidio entity -> the label set of this project's gold data.
MAP = {
    "PERSON": "PERSON",
    "ORGANIZATION": "ORG",
    "LOCATION": "ADDRESS",
    "EMAIL_ADDRESS": "EMAIL",
    "PHONE_NUMBER": "PHONE",
    "CREDIT_CARD": "CREDIT_CARD",
    "IBAN_CODE": "IBAN",
    "IP_ADDRESS": "IP",
    "URL": "URL",
    "DATE_TIME": "DATE",
}


def build(langs: list[str]) -> AnalyzerEngine:
    cfg = {
        "nlp_engine_name": "spacy",
        "models": [{"lang_code": l, "model_name": MODELS[l]} for l in langs],
    }
    nlp = NlpEngineProvider(nlp_configuration=cfg).create_engine()
    registry = RecognizerRegistry(supported_languages=langs)
    registry.load_predefined_recognizers(languages=langs, nlp_engine=nlp)
    return AnalyzerEngine(nlp_engine=nlp, registry=registry, supported_languages=langs)


def label(entity: str) -> str:
    if entity in MAP:
        return MAP[entity]
    # Country-specific identifiers (ES_NIF, DE_..., FR_...) are ID numbers here.
    return "ID_NUMBER" if entity not in {"NRP", "MEDICAL_LICENSE"} else entity


def main(src: str, dst: str) -> None:
    docs = [json.loads(l) for l in open(src, encoding="utf-8")]
    langs = [l for l in MODELS if any(d["lang"] == l for d in docs)]
    available = []
    import spacy.util

    for l in langs:
        if spacy.util.is_package(MODELS[l]):
            available.append(l)
        else:
            print(f"no spaCy model for {l}: documents in {l} are skipped", file=sys.stderr)
    engine = build(available)
    t0 = time.time()
    with open(dst, "w", encoding="utf-8") as out:
        out.write(json.dumps({"meta": {"presidio_languages": available, "version": "default config"}}) + "\n")
        for i, d in enumerate(docs):
            if d["lang"] not in available:
                continue
            res = engine.analyze(text=d["text"], language=d["lang"])
            spans = [{"s": r.start, "e": r.end, "t": label(r.entity_type), "score": r.score} for r in res]
            out.write(json.dumps({"id": d["id"], "spans": spans}) + "\n")
            if i % 200 == 0:
                print(i, f"{time.time() - t0:.0f}s", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
