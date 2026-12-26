"""Synthetic Spanish administrative and court documents with gold spans.

Four kinds: court judgments (sentencia), municipal decrees (decreto), payslips (nomina) and minutes
(acta). Everything is invented: names are random combinations, companies do not exist, and identifiers
come from the real checksum algorithms but belong to nobody. Deterministic for a given seed.

Written by the author of the rules, so it shows what is covered and what is not in this kind of text;
it is not independent evidence. Look-alikes that must stay (laws, articles, amounts) are in the text
without a gold span, and so is the date in a law's title: masking it counts as an error. Courts and town councils are labelled ORG, as the app's policy marks organizations.
"""

from __future__ import annotations

import random
import re

from .dataset import Doc, format_iban, make_date, make_dni, make_iban, make_nie, write_jsonl

KINDS = ("sentencia", "decreto", "nomina", "acta")

FIRST = ["María del Carmen", "José Antonio", "Lucía", "Francisco Javier", "Nerea", "Iker", "Montserrat", "Jordi", "Rocío",
         "Xoán", "Ainhoa", "Manuel", "Concepción", "Álvaro", "Fátima", "Mohamed", "Ioana", "Ángel Luis", "Begoña", "Sergio"]
LAST = ["García", "Fernández", "Etxeberria", "Puig", "Ferreiro", "Muñoz", "Ibáñez", "Llorente", "Benali", "Popescu", "Rey",
        "Campos", "de la Fuente", "Iglesias", "Serrano", "Cano", "Vidal", "Pastor", "Núñez", "Aguirre"]
TOWNS = ["Alcañiz", "Badajoz", "Cuenca", "Lugo", "Girona", "Vitoria-Gasteiz", "Jaén", "Teruel", "Mérida", "Getafe"]
STREETS = ["calle Real", "calle de los Olmos", "avenida de Andalucía", "plaza de España", "travesía del Carmen", "C/ San Roque"]
COMPANIES = ["Construcciones Alborada", "Talleres Meseta", "Frutas Valdeoliva", "Gestiones Ribera Alta", "Panificadora Monteluz"]
PLATE = "BCDFGHJKLMNPRSTVWXYZ"
CATASTRO_WEIGHTS = (13, 15, 12, 5, 4, 17, 9, 21, 3, 7, 1)
CATASTRO_LETTERS = "MQWERTYUIOPASDFGHJKLBZX"

TYPE_OF = {
    "person": "PERSON", "org": "ORG", "town": "ADDRESS", "street": "ADDRESS", "catastral": "ADDRESS", "email": "EMAIL",
    "phone": "PHONE", "iban": "IBAN", "date": "DATE", "dni": "ID_NUMBER", "nuss": "ID_NUMBER", "plate": "ID_NUMBER",
    "csv": "ID_NUMBER", "nig": "ID_NUMBER", "case": "ID_NUMBER", "passport": "ID_NUMBER", "employee": "ID_NUMBER",
}
SLOT = re.compile(r"\{(\w+?)(\d?)\}")

# {kind} is a value with a gold span; a digit names it, so the same number repeats the same value.
# {_law}, {_money} and {_art} are look-alikes without a gold span.
TEXTS = {
    "sentencia": [
        "{court1}\nNIG: {nig}\nProcedimiento ordinario {case1}\n\nSENTENCIA n.º {case2}\n\nEn {town1}, a {date1}.\n\n"
        "Vistos por D.ª {person1}, magistrada-juez, los autos n.º {case1}, seguidos a instancia de D. {person2}, con DNI {dni1}, "
        "contra {org1}, sobre reclamación de cantidad.\n\nPRIMERO. El actor, vecino de {town2}, con domicilio en {street1}, reclama {_money}. "
        "Es de aplicación el {_art} de la {_law}.\n\nSEGUNDO. La testigo {person3} declaró que el vehículo con matrícula {plate1} "
        "pertenecía a {person2}.\n\nFALLO: Condeno a {org1} a abonar {_money} en la cuenta {iban1}.",
        "Audiencia Provincial de {town1}\nRollo de apelación {case1}\n\nEl procurador D. {person1} interpuso recurso en nombre de {person2}, "
        "titular del pasaporte {passport1}, nacido el {date1}. Las diligencias previas {case2} se incoaron tras la denuncia de {person3}, "
        "con domicilio en {street1} de {town2} y teléfono {phone1}.\n\nConforme al {_art} de la {_law}, procede desestimar el recurso. "
        "Código Seguro de Verificación: {csv1}",
    ],
    "decreto": [
        "{council1}\nDECRETO DE ALCALDÍA\nExpediente n.º {case1}\n\nVista la solicitud presentada por {person1}, con NIF {dni1}, para la "
        "licencia de obras en {street1}, referencia catastral {catastral1}, y de acuerdo con el {_art} de la {_law}, RESUELVO:\n\n"
        "Primero. Conceder la licencia, con una tasa de {_money}.\nSegundo. Notificar a {person1} en {email1}.\n\n"
        "En {town1}, a {date1}. El alcalde, {person2}.\nCSV: {csv1}",
        "RESOLUCIÓN del expediente sancionador {case1}\n\nDenunciado: {person1} (NIE {nie1})\nVehículo: turismo, matrícula {plate1}\n"
        "Lugar: {street1}, {town1}\nImporte: {_money}\n\nEl agente comprobó el {date1} la infracción de la {_law}. Se concede un plazo de "
        "20 días hábiles para alegar. Teléfono de información: {phone1}.\n\nFirmado por la concejala {person2}.",
    ],
    "nomina": [
        "RECIBO INDIVIDUAL DE SALARIOS\nEmpresa: {org1}\nTrabajador: {surname1}\nNIF: {dni1}\nN.º afiliación S.S.: {nuss1}\n"
        "N.º de empleado: {employee1}\nCategoría: Oficial de 2.ª\nGrupo de cotización: 8\nPeriodo: 30 días\n\nSalario base  {_money}\n"
        "Plus transporte  {_money}\nIRPF 12,50 %\nLíquido a percibir  {_money}\n\nIngreso en cuenta: {iban1}\nFecha: {date1}",
        "{org1}\nDomicilio: {street1}, {town1}\n\nDatos del trabajador\nNombre: {person1}\nDNI {dni1}  Seguridad Social {nuss1}\n"
        "Antigüedad: {date1}\n\nDevengos {_money}  Deducciones {_money}\nSe transfiere a {iban1}. Dudas: {email1}.",
    ],
    "acta": [
        "ACTA DE LA JUNTA DE GOBIERNO LOCAL\n{council1}, {date1}\n\nAsistentes: {person1}, {person2} y {person3}.\nExcusa su ausencia "
        "{person4}.\n\n1. Se aprueba por unanimidad el acta anterior.\n2. Expte. {case1}: ayuda de {_money} a D.ª {person5}, DNI {dni1}, con "
        "domicilio en {street1}.\n3. {person2} pregunta por la aplicación de la {_law}.\n\nY no habiendo más asuntos, se levanta la sesión.",
        "ACTA DE LA REUNIÓN DE LA COMUNIDAD DE PROPIETARIOS\n{street1}, {town1}\n\nEn segunda convocatoria, el {date1}, preside {person1} y actúa "
        "como secretaria {person2}.\n\nSe informa de la deuda de {person3}, por {_money}. La cuenta es {iban1}. El presupuesto de {org1} se "
        "acepta. Contacto de la administradora: {phone1}, {email1}.\n\nSe cita el {_art} de la {_law}.",
    ],
}


def nuss_control(province: int, number: int) -> int:
    return (province * (10**7 if number < 10**7 else 10**8) + number) % 97


def make_nuss(rng: random.Random) -> str:
    province, number = rng.randint(1, 50), rng.randint(10**6, 10**8 - 1)
    sep = rng.choice(["", "/", " "])
    return f"{province:02d}{sep}{number:08d}{sep}{nuss_control(province, number):02d}"


def make_catastral(rng: random.Random) -> str:
    # A reference has no Ñ, whose place in the Spanish alphabet moves the letters after N by one.
    def worth(c: str) -> int:
        return int(c) if c.isdigit() else ord(c) - 64 + (1 if c > "N" else 0)

    parcel = f"{rng.randint(0, 9999999):07d}"
    sheet = rng.choice("ABCDTUVWXY") + rng.choice("FGHJKLMN") + f"{rng.randint(0, 9999):04d}" + rng.choice("ABCDEFGHNS")
    unit = f"{rng.randint(1, 60):04d}"
    control = [CATASTRO_LETTERS[sum(w * worth(c) for w, c in zip(CATASTRO_WEIGHTS, half + unit)) % 23] for half in (parcel, sheet)]
    return parcel + sheet + unit + "".join(control)


def _person(rng: random.Random) -> tuple[str, str]:
    return rng.choice(FIRST), f"{rng.choice(LAST)} {rng.choice(LAST)}"


def _value(rng: random.Random, kind: str) -> str:
    year = rng.randint(2015, 2026)
    if kind == "person":
        name = " ".join(_person(rng))
        return name.upper() if rng.random() < 0.15 else name
    if kind == "surname":
        first, last = _person(rng)
        return f"{last}, {first}"
    if kind == "dni":
        dni = make_dni(rng)
        return rng.choice([dni, f"{dni[:8]}-{dni[8:]}", f"{dni[:2]}.{dni[2:5]}.{dni[5:8]}-{dni[8:]}"])
    if kind == "case":
        return rng.choice([f"{rng.randint(1, 1999)}/{year}", f"{year}/{rng.randint(1, 99999):05d}"])
    if kind == "nig":
        return f"{rng.randint(1001, 50999):05d}-42-1-{year}-{rng.randint(1, 99999):07d}"
    if kind == "plate":
        return f"{rng.randint(0, 9999):04d}{rng.choice([' ', '', '-'])}{''.join(rng.choice(PLATE) for _ in range(3))}"
    if kind == "csv":
        return "".join(rng.choice("ABCDEFGHJKLMNPQRSTUVWXYZ") + str(rng.randint(0, 9)) for _ in range(12))
    if kind == "phone":
        n = f"{rng.choice('679')}{rng.randint(0, 99999999):08d}"
        return rng.choice([n, f"{n[:3]} {n[3:6]} {n[6:]}", f"{n[:3]} {n[3:5]} {n[5:7]} {n[7:]}", f"+34 {n}"])
    if kind == "email":
        return f"{rng.choice(['registro', 'm.garcia', 'secretaria', 'jpuig'])}{rng.randint(1, 99)}@example.org"
    simple = {
        "nie": lambda: make_nie(rng),
        "nuss": lambda: make_nuss(rng),
        "catastral": lambda: make_catastral(rng),
        "iban": lambda: format_iban(make_iban(rng, "ES"), rng.random() < 0.7),
        "date": lambda: make_date(rng, "es"),
        "passport": lambda: "".join(rng.choice("ABCDEFGH") for _ in range(3)) + f"{rng.randint(0, 999999):06d}",
        "employee": lambda: f"{rng.randint(1000, 99999)}",
        "town": lambda: rng.choice(TOWNS),
        "street": lambda: f"{rng.choice(STREETS)}, {rng.randint(1, 180)}",
        "org": lambda: f"{rng.choice(COMPANIES)}, {rng.choice(['S.L.', 'S.A.'])}",
        "court": lambda: f"Juzgado de Primera Instancia n.º {rng.randint(1, 12)} de {rng.choice(TOWNS)}",
        "council": lambda: f"Ayuntamiento de {rng.choice(TOWNS)}",
        "_law": lambda: rng.choice(["Ley 39/2015, de 1 de octubre", "Ley 1/2000", "Ley Orgánica 3/2018", "Ley 7/1985"]),
        "_art": lambda: f"artículo {rng.randint(2, 250)}.{rng.randint(1, 4)}",
        "_money": lambda: f"{rng.randint(1, 9)}.{rng.randint(0, 999):03d},{rng.randint(0, 99):02d} euros",
    }
    return simple[kind]()


GOLD_KIND = {"surname": "person", "nie": "dni", "court": "org", "council": "org"}


def make_doc(rng: random.Random, doc_id: str, kind: str) -> Doc:
    doc = Doc(id=doc_id, lang="es", case="orig", text="")
    known: dict[str, str] = {}
    template, cursor = rng.choice(TEXTS[kind]), 0
    for m in SLOT.finditer(template):
        doc.text += template[cursor : m.start()]
        cursor = m.end()
        name, number = m[1], m[2]
        value = known.setdefault(m[0], _value(rng, name)) if number else _value(rng, name)
        if not name.startswith("_"):
            gold = GOLD_KIND.get(name, name)
            doc.gold.append({"start": len(doc.text), "end": len(doc.text) + len(value), "type": TYPE_OF[gold], "kind": gold})
        doc.text += value
    doc.text += template[cursor:]
    return doc


def generate(seed: int, n: int) -> list[Doc]:
    rng = random.Random(seed)
    return [make_doc(rng, f"es{i:05d}-{KINDS[i % 4]}", KINDS[i % 4]) for i in range(n)]


def main() -> None:
    import argparse

    ap = argparse.ArgumentParser(description="Generate the synthetic Spanish documents")
    ap.add_argument("--seed", type=int, default=303)
    ap.add_argument("--n", type=int, default=400)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    write_jsonl(generate(args.seed, args.n), args.out)


if __name__ == "__main__":
    main()
