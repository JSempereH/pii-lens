# Rule layer reference

The first detection layer: regular expressions plus validators. Each rule has a stable id
that appears in the findings list and, later, in audit reports. `RULES_VERSION` in
`src/core/version.ts` changes whenever behavior changes.

Scores: 1.0 means a checksum validated the value. Pattern-only hits are lower. In the UI,
0.9 and above is high, 0.7 to 0.9 medium, below 0.7 low (dashed outline).

| Rule id                | Type        | What it matches                                                                                                   | Validation                                                                                            | Score             |
| ---------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------- |
| `email.basic`          | EMAIL       | local@domain.tld, Unicode letters, RFC length limits                                                              | none                                                                                                  | 0.97              |
| `url.scheme-or-www`    | URL         | `http(s)://`, `ftp://`, `www.`                                                                                    | host has a dot or is localhost, trailing punct cut                                                    | 0.98              |
| `ip.v4`                | IP          | dotted quad                                                                                                       | octets 0 to 255, not a netmask or 0.0.0.0                                                             | 0.9               |
| `ip.v6`                | IP          | any textual form incl. `::` and embedded IPv4                                                                     | full parse                                                                                            | 0.9               |
| `iban.mod97`           | IBAN        | country + 2 digits + BBAN, spaces or dashes allowed                                                               | ISO 7064 mod 97, per-country length                                                                   | 1.0 / 0.9 / 0.5   |
| `card.luhn`            | CREDIT_CARD | 13 to 19 digits, spaces or dashes                                                                                 | Luhn, first digit 2 to 6; without Luhn only in card groups (4-4-4-x, 4-6-5) with a known brand prefix | 1.0 / 0.5         |
| `id.es-dni`            | ID_NUMBER   | 8 digits + letter, also written with dots (`12.345.678-Z`)                                                        | mod 23 control letter                                                                                 | 1.0 / 0.5         |
| `id.es-nie`            | ID_NUMBER   | X/Y/Z + 7 digits + letter                                                                                         | mod 23 control letter                                                                                 | 1.0 / 0.5         |
| `id.es-cif`            | ID_NUMBER   | organization letter + 7 digits + control                                                                          | CIF control digit or letter                                                                           | 0.9               |
| `id.es-nuss`           | ID_NUMBER   | Social Security number: province, number, control (`28/12345678/40`)                                              | control = number mod 97, real province                                                                | 0.8 / 0.6         |
| `id.es-plate`          | ID_NUMBER   | `1234 BCD` near `matrícula`, `vehículo`...                                                                        | shape, keyword required                                                                               | 0.9               |
| `id.es-plate-compact`  | ID_NUMBER   | `1234BCD`, `1234-BCD`                                                                                             | shape only                                                                                            | 0.55              |
| `id.es-plate-old`      | ID_NUMBER   | `M-1234-AB` near the same words                                                                                   | shape, keyword required                                                                               | 0.9               |
| `id.es-catastral`      | ADDRESS     | cadastral reference, 20 characters                                                                                | both control letters                                                                                  | 1.0               |
| `id.es-csv`            | ID_NUMBER   | document verification code after `CSV` or `Código Seguro de Verificación`                                         | keyword required                                                                                      | 0.85              |
| `id.es-nig`            | ID_NUMBER   | court identification number, 19 digits                                                                            | plausible year                                                                                        | 0.75 (0.95 named) |
| `id.es-case`           | ID_NUMBER   | number after `expediente`, `autos`, `sentencia`, `rollo`, `recurso`, `procedimiento`...                           | keyword, a slash or 5 digits                                                                          | 0.7               |
| `id.es-labelled`       | ID_NUMBER   | number after `historia clínica`, `póliza`, `n.º de empleado`, `permiso de conducir`...                            | keyword required                                                                                      | 0.7               |
| `address.es-street`    | ADDRESS     | `calle de los Olmos, 12, 3.º B`                                                                                   | street word, capitals and a number                                                                    | 0.85              |
| `person.es-honorific`  | PERSON      | 2 to 4 capitalized words after `D.`, `D.ª`, `Don`, `Doña`                                                         | shape only                                                                                            | 0.8               |
| `org.es-company`       | ORG         | `Talleres Meseta, S.L.`: up to 6 capitalized words and a legal form                                               | legal form required                                                                                   |
| `org.es-public`        | ORG         | `Ayuntamiento de Lugo`, `Juzgado de lo Social n.º 3 de Jaén`                                                      | place, court type or number                                                                           |
| `org.es-institution`   | ORG         | a proper name after `Hospital`, `Banco`, `Colegio`, `Universidad`, `Asociación`...                                | shape only                                                                                            |
| `id.de-steuer-id`      | ID_NUMBER   | 11 digits, plain or 2-3-3-3 grouping                                                                              | ISO 7064 mod 11,10 and digit distribution                                                             | 0.95              |
| `id.us-ssn`            | ID_NUMBER   | `123-45-6789`                                                                                                     | never-issued ranges excluded (000, 666, 9xx, group 00, serial 0000); "SSN" nearby raises the score    | 0.7 (0.9 named)   |
| `phone.international`  | PHONE       | `+CC` or `00CC`, 8 to 15 digits                                                                                   | +34 numbers need 9 digits starting 6 to 9                                                             | 0.95 / 0.85 / 0.6 |
| `phone.es-national`    | PHONE       | 9 digits starting 6 to 9                                                                                          | none                                                                                                  | 0.8 / 0.7         |
| `phone.trunk-zero`     | PHONE       | leading 0, area code, number (DE, UK and others)                                                                  | 9 to 13 digits                                                                                        | 0.75              |
| `phone.nanp`           | PHONE       | North American 3-3-4, optional +1                                                                                 | none                                                                                                  | 0.8               |
| `date.numeric`         | DATE        | d/m/y with `/`, `.` or `-`, 2 or 4 digit year                                                                     | calendar check, leap years                                                                            | 0.9 / 0.6         |
| `date.iso`             | DATE        | y-m-d                                                                                                             | calendar check                                                                                        | 0.9               |
| `date.text-dmy`        | DATE        | `3 de abril de 2025`, `14. März 1985`, `3 April`                                                                  | EN/ES/DE months, calendar check                                                                       | 0.9 / 0.8         |
| `date.month-year`      | DATE        | `Januar 2033`, `enero de 2025`, `March 2020`                                                                      | full month name, 4-digit year, capital for `March`/`May`                                              | 0.7               |
| `date.text-mdy`        | DATE        | `April 3, 1990`                                                                                                   | calendar check, year required                                                                         | 0.9               |
| `postal.uk`            | ADDRESS     | UK postcode                                                                                                       | shape only                                                                                            | 0.8               |
| `postal.keyword`       | ADDRESS     | 4 to 6 digits (or ZIP+4) after CP, PLZ, zip, postcode, also in forms (`**Postcode:** 46226`, `postcode of 68111`) | keyword required                                                                                      | 0.85              |
| `postal.keyword-after` | ADDRESS     | 5 digits before `postcode`, `zip code`, `PLZ`                                                                     | keyword required                                                                                      | 0.8               |
| `postal.us-zip`        | ADDRESS     | ZIP after a US state (code or name) or `USA`: `NY 14221`, `KS, 66046`                                             | state code checked against the real list                                                              | 0.75              |
| `postal.ca`            | ADDRESS     | Canadian `K4N 6G3`                                                                                                | uppercase, letters Canada uses                                                                        | 0.8               |
| `postal.digits-city`   | ADDRESS     | 5 digits followed by a capitalized place name                                                                     | small stoplist (Euros, km, ...)                                                                       | 0.55              |

Scores with several values: IBAN is 1.0 when valid, 0.9 for countries without a known length
but a valid checksum, 0.5 for the right shape with a failed checksum (probable typo). DNI and
NIE are 0.5 for the right shape with a wrong control letter.

## Design choices

- **Recall first.** Typos in structured identifiers are still personal data, so a near miss
  is reported at low confidence instead of being dropped.
- **No `\b`.** JavaScript word boundaries are ASCII only, so rules use Unicode-aware lookarounds.
- **Linear time.** Quantifiers are bounded. A test feeds adversarial inputs and fails if a
  rule goes quadratic (the email rule did once, which is why that test exists).
- **Separators as they are printed.** Typographic hyphens (U+2010 to U+2015, U+2212) and special spaces
  (no-break, thin, ...) are read as `-` and a space before the rules run, one character for one, so
  offsets do not move. PDFs and word processors write them inside phone and identity numbers.
- **Offsets** are UTF-16 code units, end exclusive.

## Known limitations

- Names, organizations and street addresses are the model's job. The rules only find Spanish names after a
  courtesy title, Spanish streets with a number, and Spanish organizations with a legal form or a telling first word.
- `sentencia n.º 45/2019` is masked too when it cites published case law, which is not personal: review it.
- A postal code with no keyword, state or city next to it (a bare `66046`) is not matched. The 5 digit
  shape alone is too common. A US social security number written without hyphens is not matched either.
- A card number without a valid checksum is kept at 0.5 only when it is written in groups the way
  cards are. A bare run of digits without a checksum is ignored.
- Bare domains (`example.com` without `www.`) are not matched. A month and year in words (`Januar 2033`) is, at 0.7. A bare year, `11/28` and `04/2018` are not.
- Spanish NIFs of natural persons that start with K, L or M are not validated.
- Nine digit numbers starting with 6 to 9 are read as Spanish phones, and any 5 digit number
  before a capitalized word may be read as a postal code. Both produce false positives by design.
- CIF validation passes roughly 1 in 10 random strings of that shape, hence the 0.9 cap.
- Phone, date and postal formats cover Spain, Germany, the UK and North America. Other
  countries are only caught by the generic international pattern.
- Text inside images or scanned PDFs is out of scope for this layer.
