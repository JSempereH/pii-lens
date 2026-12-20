"""Deliberately naive baselines, to show what validators and the model add.

They are not strawmen with bugs: they are what many quick scripts do (regexes without
checksums, "two capitalized words is a name").
"""

from __future__ import annotations

import re

_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("EMAIL", re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")),
    ("URL", re.compile(r"https?://[^\s,;]+")),
    ("IP", re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")),
    ("IBAN", re.compile(r"\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b")),
    ("CREDIT_CARD", re.compile(r"\b(?:\d[ -]?){13,19}\b")),
    ("PHONE", re.compile(r"\+?\(?\d[\d ()-]{7,}\d")),
    ("DATE", re.compile(r"\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b")),
    ("ID_NUMBER", re.compile(r"\b[XYZ]?\d{7,8}[A-Z]\b")),
]

_CAPS = re.compile(r"\b[A-ZÀ-Ý][a-zà-ÿ]+(?:\s+[A-ZÀ-Ý][a-zà-ÿ]+)+\b")


def naive_regex(text: str) -> list[dict]:
    """Regexes only, no checksums, no context. First pattern to claim characters wins."""
    taken = [False] * len(text)
    out: list[dict] = []
    for type_, pattern in _PATTERNS:
        for m in pattern.finditer(text):
            if any(taken[m.start() : m.end()]):
                continue
            for i in range(m.start(), m.end()):
                taken[i] = True
            out.append({"s": m.start(), "e": m.end(), "t": type_})
    return sorted(out, key=lambda x: x["s"])


def capitalized_names(text: str) -> list[dict]:
    """Two or more consecutive Capitalized words are a person."""
    return [{"s": m.start(), "e": m.end(), "t": "PERSON"} for m in _CAPS.finditer(text)]


def naive_all(text: str) -> list[dict]:
    spans = naive_regex(text)
    for n in capitalized_names(text):
        if not any(n["s"] < s["e"] and s["s"] < n["e"] for s in spans):
            spans.append(n)
    return sorted(spans, key=lambda x: x["s"])
