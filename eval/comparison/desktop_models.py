"""Runs larger, desktop-sized PII models over an evaluation set (step 1 of the desktop question).

Not part of PII Lens and not needed by it: an offline experiment with heavy dependencies
(torch, transformers, gliner, gliner2, llama-cpp-python) that answers one question: would a model
too big for the browser find more personal data than the shipped DistilBERT, at what precision and
at what speed? Every candidate runs on CPU, as it would on an ordinary laptop.

    python -I eval/comparison/desktop_models.py <candidate> <models dir> <dataset.jsonl> <ids.txt> <out.jsonl>

`ids.txt` lists the document ids to run (one per line), so every candidate sees the same documents.
Output: one line per document, {"id", "spans": [{"s","e","t","p","label"}], "ms"}, where `t` is one
of this project's types and `label` the model's own label. Scoring is in score_desktop.py.
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

# ---------------------------------------------------------------------------------------------
# Labels. Zero-shot models (GLiNER) are asked for these descriptions, each mapped to our type.
# The list names what PII Lens claims to detect; nothing else is asked for.
# ---------------------------------------------------------------------------------------------
GLINER_LABELS: dict[str, str] = {
    "person": "PERSON",
    "email": "EMAIL",
    "phone number": "PHONE",
    "address": "ADDRESS",
    "city": "ADDRESS",
    "postal code": "ADDRESS",
    "organization": "ORG",
    "date": "DATE",
    "date of birth": "DATE",
    "national id number": "ID_NUMBER",
    "social security number": "ID_NUMBER",
    "tax identification number": "ID_NUMBER",
    "passport number": "ID_NUMBER",
    "driver's license number": "ID_NUMBER",
    "iban": "IBAN",
    "bank account number": "IBAN",
    "credit card number": "CREDIT_CARD",
    "ip address": "IP",
    "url": "URL",
}

# GLiNER2-PII has a fixed label set (model card); the ones that are ours. It has no organization,
# URL or generic date label.
GLINER2_LABELS: dict[str, str] = {
    "person": "PERSON",
    "full_name": "PERSON",
    "first_name": "PERSON",
    "middle_name": "PERSON",
    "last_name": "PERSON",
    "date_of_birth": "DATE",
    "email": "EMAIL",
    "phone_number": "PHONE",
    "address": "ADDRESS",
    "street_address": "ADDRESS",
    "city": "ADDRESS",
    "postal_code": "ADDRESS",
    "government_id": "ID_NUMBER",
    "national_id_number": "ID_NUMBER",
    "passport_number": "ID_NUMBER",
    "drivers_license_number": "ID_NUMBER",
    "license_number": "ID_NUMBER",
    "tax_id": "ID_NUMBER",
    "tax_number": "ID_NUMBER",
    "bank_account": "IBAN",
    "account_number": "IBAN",
    "iban": "IBAN",
    "payment_card": "CREDIT_CARD",
    "card_number": "CREDIT_CARD",
    "ip_address": "IP",
    "sensitive_date": "DATE",
    "document_date": "DATE",
    "transaction_date": "DATE",
}

# bardsai v3: BIO labels from its config, mapped by name (anything not listed is dropped).
BARDSAI_MAP: dict[str, str] = {
    "PERSON_NAME": "PERSON",
    "PERSON_ALIAS": "PERSON",
    "EMAIL_ADDRESS": "EMAIL",
    "PHONE_NUMBER": "PHONE",
    "POSTAL_ADDRESS": "ADDRESS",
    "LOCATION": "ADDRESS",
    "GEO_LOCATION": "ADDRESS",
    "ORGANIZATION_NAME": "ORG",
    "DATE_OF_BIRTH": "DATE",
    "DATE_TIME": "DATE",
    "PERSON_IDENTIFIER": "ID_NUMBER",
    "DOCUMENT_IDENTIFIER": "ID_NUMBER",
    "BANK_ACCOUNT_IDENTIFIER": "IBAN",
    "PAYMENT_CARD": "CREDIT_CARD",
    "IP_ADDRESS": "IP",
    "URL": "URL",
    "IDENTIFYING_LINK": "URL",
}

LLM_TYPES = ["PERSON", "EMAIL", "PHONE", "ADDRESS", "ORG", "DATE", "ID_NUMBER", "IBAN", "CREDIT_CARD", "IP", "URL"]

LLM_PROMPT = """You find personal data in a document so that it can be masked before the document is shared.
List every piece of personal data in the text, copied exactly as written (same spelling, case, spacing and punctuation), with one of these types:
PERSON (names of people, whole or partial), EMAIL, PHONE, ADDRESS (street addresses, cities, postal codes, regions, countries when part of an address), ORG (companies, hospitals, institutions), DATE (any calendar date), ID_NUMBER (national ID, tax, social security, passport, licence, patient or record numbers), IBAN (bank accounts), CREDIT_CARD, IP, URL.
Do not list job titles, generic words, medical conditions or amounts.
Answer only with JSON: {"items": [{"text": "...", "type": "..."}]}. An empty list if there is nothing."""


def chunks(text: str, size: int, overlap: int) -> list[tuple[int, str]]:
    """Splits at whitespace into pieces of at most `size` characters that overlap by about `overlap`."""
    out: list[tuple[int, str]] = []
    start = 0
    n = len(text)
    while start < n:
        end = min(n, start + size)
        if end < n:
            cut = max(text.rfind("\n", start + size // 2, end), text.rfind(" ", start + size // 2, end))
            if cut > start:
                end = cut
        out.append((start, text[start:end]))
        if end >= n:
            break
        nxt = end - overlap
        sp = text.find(" ", nxt, end)
        start = sp + 1 if sp > start else end
    return out


class Gliner:
    def __init__(self, path: str, threshold: float) -> None:
        from gliner import GLiNER

        onnx = Path(path) / "model_quantized.onnx"
        if onnx.exists():  # a quantized ONNX export (quantize_gliner.py), run with onnxruntime
            self.model = GLiNER.from_pretrained(path, load_onnx_model=True, onnx_model_file=onnx.name)
        else:
            self.model = GLiNER.from_pretrained(path)
            self.model.eval()
        self.threshold = threshold

    def predict(self, text: str) -> list[dict]:
        out = []
        labels = list(GLINER_LABELS)
        for off, piece in chunks(text, 1000, 150):
            for e in self.model.predict_entities(piece, labels, threshold=self.threshold):
                out.append({"s": off + e["start"], "e": off + e["end"], "t": GLINER_LABELS[e["label"]], "p": round(float(e["score"]), 4), "label": e["label"]})
        return out


class Gliner2:
    def __init__(self, path: str, threshold: float) -> None:
        from gliner2 import GLiNER2

        self.model = GLiNER2.from_pretrained(path)
        self.threshold = threshold

    def predict(self, text: str) -> list[dict]:
        out = []
        labels = list(GLINER2_LABELS)
        for off, piece in chunks(text, 1000, 150):
            res = self.model.extract_entities(piece, labels, threshold=self.threshold, include_spans=True, include_confidence=True)
            for label, items in res.get("entities", {}).items():
                for it in items:
                    if not isinstance(it, dict) or "start" not in it:
                        continue
                    out.append({"s": off + it["start"], "e": off + it["end"], "t": GLINER2_LABELS[label], "p": round(float(it.get("confidence", 1.0)), 4), "label": label})
        return out


class Bards:
    """Uses the decoding the model card prescribes (pii_detector.py in the model repository, read
    before use): word-level labels from pooled sub-token probabilities, plus its format checks."""

    def __init__(self, path: str, threshold: float) -> None:
        import importlib.util

        spec = importlib.util.spec_from_file_location("pii_detector", Path(path) / "pii_detector.py")
        assert spec and spec.loader
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        self.det = mod.PIIDetector(path)

    def predict(self, text: str) -> list[dict]:
        out = []
        for e in self.det.predict(text):
            t = BARDSAI_MAP.get(e["label"])
            if t is not None:
                out.append({"s": e["start"], "e": e["end"], "t": t, "p": 1.0, "label": e["label"]})
        return out


class Llm:
    def __init__(self, path: str, threshold: float) -> None:
        from llama_cpp import Llama

        self.llm = Llama(model_path=path, n_ctx=4096, n_threads=4, verbose=False, seed=0)

    def predict(self, text: str) -> list[dict]:
        out = []
        for off, piece in chunks(text, 2500, 200):
            r = self.llm.create_chat_completion(
                messages=[{"role": "system", "content": LLM_PROMPT}, {"role": "user", "content": piece}],
                temperature=0.0,
                max_tokens=1200,
                response_format={"type": "json_object"},
            )
            try:
                items = json.loads(r["choices"][0]["message"]["content"]).get("items", [])
            except (json.JSONDecodeError, AttributeError):
                items = []
            for it in items:
                if not isinstance(it, dict):
                    continue
                val, t = str(it.get("text", "")).strip(), str(it.get("type", ""))
                if t not in LLM_TYPES or len(val) < 2:
                    continue
                # Every occurrence of the copied value, as a masking tool would treat it.
                for m in re.finditer(re.escape(val), piece):
                    out.append({"s": off + m.start(), "e": off + m.end(), "t": t, "p": 1.0, "label": t})
        return out


CANDIDATES = {
    # key: (class, directory under the models dir, threshold from the model card)
    "gliner-pii-large": (Gliner, "knowledgator__gliner-pii-large-v1.0", 0.3),
    "gliner-multi-pii": (Gliner, "urchade__gliner_multi_pii-v1", 0.5),
    # The same model exported to ONNX, embeddings int8 and other weights 4-bit (quantize_gliner.py).
    "gliner-multi-pii-q4": (Gliner, "gliner-multi-pii-q4", 0.5),
    "gliner-multi-pii-q8": (Gliner, "gliner-multi-pii-q8", 0.5),
    "gliner2-pii": (Gliner2, "fastino__gliner2-privacy-filter-PII-multi", 0.5),
    "bardsai-v3": (Bards, "bardsai__eu-pii-anonimization-multilang-v3", 0.5),
    "qwen3-4b": (Llm, "qwen3-4b/Qwen3-4B-Instruct-2507-Q4_K_M.gguf", 0.0),
}


def main() -> None:
    key, models, dataset, ids_file, out_file = sys.argv[1:6]
    cls, sub, threshold = CANDIDATES[key]
    ids = [l.strip() for l in Path(ids_file).read_text().splitlines() if l.strip()]
    docs = {d["id"]: d for d in (json.loads(l) for l in Path(dataset).read_text(encoding="utf-8").splitlines() if l.strip())}
    t0 = time.perf_counter()
    model = cls(str(Path(models) / sub), threshold)
    load_ms = (time.perf_counter() - t0) * 1000
    out = Path(out_file)
    done = set()
    if out.exists():
        done = {json.loads(l).get("id") for l in out.read_text().splitlines() if l.strip()}
    with out.open("a", encoding="utf-8") as f:
        if not done:
            f.write(json.dumps({"meta": {"candidate": key, "threshold": threshold, "load_ms": load_ms}}) + "\n")
        for i, doc_id in enumerate(ids):
            if doc_id in done:
                continue
            text = docs[doc_id]["text"]
            t = time.perf_counter()
            spans = model.predict(text)
            ms = (time.perf_counter() - t) * 1000
            f.write(json.dumps({"id": doc_id, "spans": spans, "ms": ms}, ensure_ascii=False) + "\n")
            f.flush()
            if i % 20 == 0:
                print(f"{key} {Path(dataset).stem} {i + 1}/{len(ids)} {ms:.0f} ms", flush=True)


if __name__ == "__main__":
    main()
