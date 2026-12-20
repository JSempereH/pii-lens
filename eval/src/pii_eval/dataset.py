"""Synthetic multilingual PII dataset with gold spans.

Everything here is generated: names are random combinations of common given names and
surnames, organizations are invented, identifiers are produced by the real checksum
algorithms (so validators accept them) but belong to nobody. No real person's data is
used. The generator is deterministic for a given seed.

Gold labels follow the project policy (recall first): a mistyped IBAN or ID number is
still labelled, because it is probably a typo of real data.
"""

from __future__ import annotations

import json
import random
import re
from dataclasses import dataclass, field
from datetime import date

LANGS = ("en", "es", "de", "fr")

FIRST = {
    "en": ["James", "Emily", "Oliver", "Sophia", "Liam", "Grace", "Henry", "Chloe", "Jack", "Amelia", "Noah", "Hannah"],
    "es": ["Carmen", "Javier", "Lucía", "Miguel", "Elena", "Pablo", "Marta", "Andrés", "Sofía", "Raúl", "Irene", "Diego"],
    "de": ["Hans", "Anna", "Lukas", "Katharina", "Jonas", "Lena", "Felix", "Sabine", "Tobias", "Greta", "Jürgen", "Ingrid"],
    "fr": ["Pierre", "Camille", "Louis", "Élodie", "Julien", "Manon", "Hugo", "Claire", "Mathieu", "Inès", "Antoine", "Léa"],
}
LAST = {
    "en": ["Walker", "Turner", "Harris", "Bennett", "Fletcher", "Hughes", "Ward", "Palmer", "Reed", "Morgan"],
    "es": ["Ortega", "Navarro", "Romero", "Castillo", "Herrera", "Molina", "Vega", "Santos", "Cabrera", "Ibáñez"],
    "de": ["Müller", "Schneider", "Becker", "Hoffmann", "Koch", "Richter", "Wolf", "Neumann", "Schröder", "Lange"],
    "fr": ["Dubois", "Lambert", "Fontaine", "Rousseau", "Moreau", "Girard", "Blanc", "Mercier", "Garnier", "Faure"],
}
ORG_A = ["Northwind", "Altavista", "Bluecrest", "Meridian", "Solaris", "Ironbridge", "Lumina", "Redwood", "Cascada", "Vertex"]
ORG_B = ["Logistics", "Consulting", "Systems", "Foods", "Energy", "Labs", "Partners", "Retail", "Software", "Holdings"]
ORG_SUFFIX = {"en": ["Ltd", "Inc", "LLC"], "es": ["S.L.", "S.A."], "de": ["GmbH", "AG"], "fr": ["SARL", "SAS"]}
CITIES = {
    "en": ["London", "Manchester", "Boston", "Seattle", "Dublin", "Leeds"],
    "es": ["Madrid", "Sevilla", "Valencia", "Bilbao", "Zaragoza", "Málaga"],
    "de": ["Berlin", "München", "Hamburg", "Köln", "Leipzig", "Stuttgart"],
    "fr": ["Paris", "Lyon", "Marseille", "Toulouse", "Nantes", "Lille"],
}
STREETS = {
    "en": ["High Street", "Station Road", "Church Lane", "Park Avenue"],
    "es": ["Calle Mayor", "Avenida de la Paz", "Calle del Sol", "Paseo del Prado"],
    "de": ["Hauptstraße", "Bahnhofstraße", "Gartenweg", "Schillerstraße"],
    "fr": ["Rue de la Paix", "Avenue Victor Hugo", "Rue du Moulin", "Boulevard Voltaire"],
}
EMAIL_DOMAINS = ["example.org", "example.com", "mail.test", "corp.example.net", "firma.example.de"]
MONTHS = {
    "en": ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    "es": ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
    "de": ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
    "fr": ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
}

# Slot codes: P person, O org, L place, A street address, E email, T phone, B iban,
# C card, D id number, I ip, U url, W date, N hard negative (not PII).
TEMPLATES = {
    "en": [
        "My name is {P} and I work at {O} in {L}.",
        "Please contact {P} at {E} or call {T}.",
        "The invoice must be paid to {B} before {W}.",
        "{P} lives at {A}.",
        "Card on file: {C}. Billing contact: {P}.",
        "The server {I} was accessed from {U} on {W}.",
        "Order {N} was shipped to {L} by {O}.",
        "Born on {W}, {P} moved to {L}.",
        "Version {N} of the report is available at {U}.",
        "The meeting with {O} is on {W}. Nothing else to report.",
    ],
    "es": [
        "Me llamo {P} y trabajo en {O}, en {L}.",
        "Contacte con {P} en {E} o llame al {T}.",
        "La factura debe abonarse en {B} antes del {W}.",
        "{P} vive en {A}.",
        "Tarjeta registrada: {C}. Titular: {P}.",
        "Su DNI es {D} y su teléfono {T}.",
        "El pedido {N} se envió a {L} desde {O}.",
        "Nacido el {W}, {P} se mudó a {L}.",
        "El informe versión {N} está en {U}.",
        "La reunión con {O} es el {W}. Sin más novedades.",
    ],
    "de": [
        "Mein Name ist {P} und ich arbeite bei {O} in {L}.",
        "Bitte kontaktieren Sie {P} unter {E} oder rufen Sie {T} an.",
        "Die Rechnung ist auf {B} bis zum {W} zu begleichen.",
        "{P} wohnt in der {A}.",
        "Hinterlegte Karte: {C}. Ansprechpartner: {P}.",
        "Der Server {I} wurde von {U} am {W} aufgerufen.",
        "Die Bestellung {N} ging an {L} über {O}.",
        "Geboren am {W}, zog {P} nach {L}.",
        "Version {N} des Berichts finden Sie unter {U}.",
        "Das Treffen mit {O} ist am {W}. Sonst nichts Neues.",
    ],
    "fr": [
        "Je m'appelle {P} et je travaille chez {O} à {L}.",
        "Veuillez contacter {P} à {E} ou appeler le {T}.",
        "La facture doit être réglée sur {B} avant le {W}.",
        "{P} habite au {A}.",
        "Carte enregistrée : {C}. Titulaire : {P}.",
        "Le serveur {I} a été consulté depuis {U} le {W}.",
        "La commande {N} a été expédiée à {L} par {O}.",
        "Né le {W}, {P} a déménagé à {L}.",
        "La version {N} du rapport est disponible sur {U}.",
        "La réunion avec {O} a lieu le {W}. Rien d'autre à signaler.",
    ],
}
FILLER = {
    "en": ["Thank you for your patience.", "We will get back to you shortly.", "This is a routine notice."],
    "es": ["Gracias por su paciencia.", "Nos pondremos en contacto en breve.", "Este es un aviso rutinario."],
    "de": ["Vielen Dank für Ihre Geduld.", "Wir melden uns in Kürze.", "Dies ist eine Routinemitteilung."],
    "fr": ["Merci de votre patience.", "Nous reviendrons vers vous rapidement.", "Ceci est un avis de routine."],
}

TYPE_OF = {
    "P": "PERSON", "O": "ORG", "L": "ADDRESS", "A": "ADDRESS", "E": "EMAIL", "T": "PHONE",
    "B": "IBAN", "C": "CREDIT_CARD", "D": "ID_NUMBER", "I": "IP", "U": "URL", "W": "DATE",
}
SLOT = re.compile(r"\{([A-Z])\}")


@dataclass
class Doc:
    id: str
    lang: str
    case: str  # "orig" | "lower" | "upper"
    text: str
    gold: list[dict] = field(default_factory=list)  # {start, end, type, kind}

    def to_json(self) -> str:
        return json.dumps({"id": self.id, "lang": self.lang, "case": self.case, "text": self.text, "gold": self.gold}, ensure_ascii=False)


# ---- identifier generators (real checksum algorithms) ----------------------------------

def _mod97(digits: str) -> int:
    rem = 0
    for ch in digits:
        rem = (rem * 10 + int(ch)) % 97
    return rem


def make_iban(rng: random.Random, country: str) -> str:
    lengths = {"ES": 24, "DE": 22, "FR": 27, "GB": 22}
    length = lengths[country]
    if country == "GB":
        bban = "".join(rng.choice("ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(4)) + "".join(rng.choice("0123456789") for _ in range(length - 8))
    else:
        bban = "".join(rng.choice("0123456789") for _ in range(length - 4))
    numeric = "".join(str(ord(c) - 55) if c.isalpha() else c for c in bban + country + "00")
    check = 98 - _mod97(numeric)
    return f"{country}{check:02d}{bban}"


def format_iban(iban: str, spaced: bool) -> str:
    return " ".join(iban[i : i + 4] for i in range(0, len(iban), 4)) if spaced else iban


def luhn_digit(body: str) -> str:
    total = 0
    for i, ch in enumerate(reversed(body)):
        d = int(ch)
        if i % 2 == 0:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return str((10 - total % 10) % 10)


def make_card(rng: random.Random) -> str:
    body = rng.choice(["4", "51", "52", "37"]) 
    length = 15 if body == "37" else 16
    while len(body) < length - 1:
        body += rng.choice("0123456789")
    number = body + luhn_digit(body)
    sep = rng.choice([" ", "-", ""])
    groups = [number[i : i + 4] for i in range(0, len(number), 4)]
    return sep.join(groups)


DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE"


def make_dni(rng: random.Random) -> str:
    n = rng.randrange(10_000_000, 99_999_999)
    return f"{n}{DNI_LETTERS[n % 23]}"


def make_nie(rng: random.Random) -> str:
    prefix = rng.choice("XYZ")
    n = rng.randrange(1_000_000, 9_999_999)
    value = int("XYZ".index(prefix).__str__() + f"{n:07d}")
    return f"{prefix}{n:07d}{DNI_LETTERS[value % 23]}"


def typo(rng: random.Random, value: str) -> str:
    positions = [i for i, c in enumerate(value) if c.isdigit()]
    if not positions:
        return value
    i = rng.choice(positions)
    new = rng.choice([d for d in "0123456789" if d != value[i]])
    return value[:i] + new + value[i + 1 :]


def make_phone(rng: random.Random, lang: str) -> str:
    d = lambda n: "".join(rng.choice("0123456789") for _ in range(n))  # noqa: E731
    if lang == "es":
        return rng.choice([f"+34 6{d(2)} {d(3)} {d(3)}", f"6{d(2)} {d(2)} {d(2)} {d(2)}", f"+34 9{d(2)} {d(3)} {d(3)}"])
    if lang == "de":
        return rng.choice([f"+49 30 {d(8)}", f"0151 {d(8)}", f"+49 151 {d(8)}"])
    if lang == "fr":
        return rng.choice([f"+33 6 {d(2)} {d(2)} {d(2)} {d(2)}", f"06 {d(2)} {d(2)} {d(2)} {d(2)}"])
    return rng.choice([f"+44 7{d(3)} {d(6)}", f"(212) 555-{d(4)}", f"+1 212 555 {d(4)}", f"020 7{d(3)} {d(4)}"])


def make_date(rng: random.Random, lang: str) -> str:
    y, m, dd = rng.randrange(1950, 2024), rng.randrange(1, 13), rng.randrange(1, 29)
    style = rng.choice(["text", "numeric", "iso"] if lang != "fr" else ["text", "numeric"])
    if style == "iso":
        return date(y, m, dd).isoformat()
    if style == "numeric":
        if lang == "en":
            return f"{m:02d}/{dd:02d}/{y}"
        return f"{dd:02d}/{m:02d}/{y}" if lang in ("es", "fr") else f"{dd:02d}.{m:02d}.{y}"
    name = MONTHS[lang][m - 1]
    return {"en": f"{name} {dd}, {y}", "es": f"{dd} de {name} de {y}", "de": f"{dd}. {name} {y}", "fr": f"{dd} {name} {y}"}[lang]


def make_ip(rng: random.Random) -> str:
    if rng.random() < 0.2:
        return "2001:db8:" + ":".join(f"{rng.randrange(0, 65535):x}" for _ in range(3)) + "::" + f"{rng.randrange(1, 65535):x}"
    return ".".join(str(rng.randrange(1, 255)) for _ in range(4))


def make_url(rng: random.Random) -> str:
    host = rng.choice(["portal", "docs", "files", "intranet"]) + "." + rng.choice(["example.org", "example.com", "corp.example.net"])
    return "https://" + host + "/" + rng.choice(["report", "invoice", "case", "view"]) + "/" + str(rng.randrange(100, 9999))


def make_negative(rng: random.Random) -> str:
    """Strings that look like PII to a naive detector but are not."""
    d = lambda n: "".join(rng.choice("0123456789") for _ in range(n))  # noqa: E731
    return rng.choice(
        [
            f"6{d(8)}",  # 9 digits starting with 6: looks like a Spanish phone
            f"INV-{rng.randrange(2019, 2025)}-{d(6)}",
            f"{rng.randrange(1, 12)}.{rng.randrange(0, 20)}.{rng.randrange(0, 20)}.{rng.randrange(0, 500)}",  # version, looks like IPv4
            f"{d(16)}",  # 16 digits that usually fail Luhn
            f"SKU-{d(5)}-{rng.choice('ABCDEFGH')}",
            f"{d(4)} {d(4)} {d(4)}",
        ]
    )


# ---- document assembly ---------------------------------------------------------------

def _value(rng: random.Random, code: str, lang: str, state: dict) -> tuple[str, str]:
    """Returns (surface text, kind). Persons repeat inside a document, as in real text."""
    if code == "P":
        if state.get("person") and rng.random() < 0.3:
            return state["person"], "person"
        name = f"{rng.choice(FIRST[lang])} {rng.choice(LAST[lang])}"
        state["person"] = name
        return name, "person"
    if code == "O":
        return f"{rng.choice(ORG_A)} {rng.choice(ORG_B)} {rng.choice(ORG_SUFFIX[lang])}" if rng.random() < 0.7 else f"{rng.choice(ORG_A)} {rng.choice(ORG_B)}", "org"
    if code == "L":
        return rng.choice(CITIES[lang]), "place"
    if code == "A":
        city = rng.choice(CITIES[lang])
        num = rng.randrange(1, 120)
        zip5 = f"{rng.randrange(10000, 99999)}"
        street = rng.choice(STREETS[lang])
        if lang == "en":
            return f"{num} {street}, {city}", "street"
        if lang == "de":
            return f"{street} {num}, {zip5} {city}", "street"
        return f"{street} {num}, {zip5} {city}", "street"
    if code == "E":
        first = rng.choice(FIRST[lang]).lower()
        last = rng.choice(LAST[lang]).lower()
        first = first.encode("ascii", "ignore").decode() or "user"
        last = last.encode("ascii", "ignore").decode() or "name"
        return f"{first}.{last}{rng.randrange(1, 99)}@{rng.choice(EMAIL_DOMAINS)}", "email"
    if code == "T":
        return make_phone(rng, lang), "phone"
    if code == "B":
        country = {"en": "GB", "es": "ES", "de": "DE", "fr": "FR"}[lang] if rng.random() < 0.8 else rng.choice(["ES", "DE", "FR", "GB"])
        iban = make_iban(rng, country)
        text = format_iban(iban, rng.random() < 0.85)
        return (typo(rng, text), "iban-typo") if rng.random() < 0.05 else (text, "iban")
    if code == "C":
        return make_card(rng), "card"
    if code == "D":
        value = make_dni(rng) if rng.random() < 0.7 else make_nie(rng)
        return (typo(rng, value), "id-typo") if rng.random() < 0.05 else (value, "id")
    if code == "I":
        return make_ip(rng), "ip"
    if code == "U":
        return make_url(rng), "url"
    if code == "W":
        return make_date(rng, lang), "date"
    if code == "N":
        return make_negative(rng), "negative"
    raise ValueError(code)


def make_doc(rng: random.Random, doc_id: str) -> Doc:
    lang = rng.choice(LANGS)
    sentences = rng.sample(TEMPLATES[lang], k=rng.randrange(3, 7))
    sentences.insert(rng.randrange(0, len(sentences) + 1), rng.choice(FILLER[lang]))
    text = ""
    gold: list[dict] = []
    state: dict = {}
    for sentence in sentences:
        pos = 0
        for m in SLOT.finditer(sentence):
            text += sentence[pos : m.start()]
            value, kind = _value(rng, m.group(1), lang, state)
            if m.group(1) != "N":
                gold.append({"start": len(text), "end": len(text) + len(value), "type": TYPE_OF[m.group(1)], "kind": kind})
            text += value
            pos = m.end()
        text += sentence[pos:] + " "
    text = text.rstrip()
    case = "orig"
    r = rng.random()
    if r < 0.12 and len(text.lower()) == len(text):
        text, case = text.lower(), "lower"
    elif r < 0.16 and len(text.upper()) == len(text):
        text, case = text.upper(), "upper"
    return Doc(doc_id, lang, case, text, gold)


def generate(seed: int, n: int, prefix: str = "d") -> list[Doc]:
    rng = random.Random(seed)
    return [make_doc(rng, f"{prefix}{i:05d}") for i in range(n)]


def write_jsonl(docs: list[Doc], path: str) -> None:
    with open(path, "w", encoding="utf-8") as f:
        for d in docs:
            f.write(d.to_json() + "\n")


def main() -> None:
    import argparse

    ap = argparse.ArgumentParser(description="Generate the synthetic PII dataset")
    ap.add_argument("--seed", type=int, required=True)
    ap.add_argument("--n", type=int, default=1500)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    write_jsonl(generate(args.seed, args.n), args.out)


if __name__ == "__main__":
    main()
