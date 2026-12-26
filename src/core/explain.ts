import type { Span } from "./types";

/** Plain-language description of each rule, for the "why was this masked" view. See docs/rules.md. */
const RULE_TEXT: Readonly<Record<string, string>> = {
  "email.basic": "Looks like an email address: local part, @, domain with a dot.",
  "url.scheme-or-www": "Starts with http(s)://, ftp:// or www. and has a valid host.",
  "ip.v4": "Four numbers from 0 to 255 separated by dots.",
  "ip.v6": "Eight groups of hexadecimal digits separated by colons.",
  "phone.international": "A phone number with a + country prefix and a plausible number of digits.",
  "phone.es-national": "A Spanish national phone number (9 digits starting with 6, 7, 8 or 9).",
  "phone.fr-national": "A French national phone number (10 digits starting with 0).",
  "phone.context-digits": "A run of digits right after a word such as phone, tel or móvil.",
  "phone.trunk-zero":
    "A number with a leading 0, an area code and 9 to 13 digits (DE, UK and others).",
  "phone.nanp": "A North American number in the 3-3-4 layout.",
  "iban.mod97":
    "An IBAN: country code, check digits and an account number. The checksum was verified.",
  "card.luhn": "13 to 19 digits that pass the Luhn checksum of payment cards.",
  "postal.uk": "The shape of a UK postcode.",
  "postal.keyword": "Digits right after a word such as CP, PLZ, zip or postcode.",
  "postal.keyword-after": "Five digits right before a word such as postcode, zip code or PLZ.",
  "postal.us-zip": "A ZIP code after a US state name or code.",
  "postal.ca": "The shape of a Canadian postal code.",
  "postal.digits-city": "Five digits followed by a capitalized place name.",
  "date.numeric": "A day/month/year date written with numbers. The calendar date was checked.",
  "date.iso": "A year-month-day date. The calendar date was checked.",
  "date.text-dmy": "A date with the month written as a word (3 de abril de 2025, 14. März 1985).",
  "date.text-mdy": "A date written month first (April 3, 1990).",
  "date.month-year": "A month name followed by a year.",
  "id.es-dni": "A Spanish DNI: 8 digits and a control letter. The letter was verified.",
  "id.es-nie": "A Spanish NIE: X, Y or Z, 7 digits and a control letter. The letter was verified.",
  "id.es-cif": "A Spanish company tax number (CIF). The control character was verified.",
  "id.es-nuss":
    "A Spanish Social Security number (province, number, control). The control digits were verified.",
  "id.es-plate": "A Spanish number plate near a word such as matrícula or vehículo.",
  "id.es-plate-compact": "The shape of a Spanish number plate: four digits and three consonants.",
  "id.es-plate-old": "An older Spanish number plate near a word such as matrícula or vehículo.",
  "id.es-catastral": "A Spanish cadastral reference. Both control letters were verified.",
  "id.es-csv":
    "The verification code (CSV) of a Spanish electronic document. It can be used to download the original.",
  "id.es-nig": "A Spanish court identification number (NIG), with its year in the right place.",
  "id.es-case": "A case number right after a word such as expediente, autos, sentencia or recurso.",
  "id.es-labelled":
    "A number right after its label, such as historia clínica, póliza or permiso de conducir.",
  "address.es-street": "A Spanish street name followed by its number.",
  "person.es-honorific": "Capitalized words right after D., D.ª, Don or Doña.",
  "org.es-company": "Capitalized words followed by a Spanish legal form such as S.L. or S.A.",
  "org.es-public":
    "A local administration or court (Ayuntamiento, Juzgado, Audiencia…), usually with its place.",
  "org.es-institution":
    "A proper name after a word such as Banco, Hospital, Colegio, Universidad or Asociación.",
  "id.de-steuer-id":
    "A German tax identification number (11 digits). The check digit was verified.",
  "id.us-ssn": "A US Social Security number in the 3-2-4 layout, in a valid range.",
  "id.keyword": "An identifier right after a word such as ID, passport or customer number.",
};

export interface Explanation {
  /** One line: who found it. */
  readonly source: string;
  /** What the rule or layer looks for. */
  readonly detail: string;
  /** What the confidence means for this kind of finding. */
  readonly confidence: string;
}

function confidenceNote(score: number, checksum: boolean): string {
  if (checksum && score >= 1)
    return "A checksum validated the value, so this is very unlikely to be a coincidence.";
  if (score >= 0.9) return "High confidence: the pattern is specific.";
  if (score >= 0.7)
    return "Medium confidence: the pattern can also match other things. Worth a look.";
  return "Low confidence: this is a loose pattern. Check it before relying on it.";
}

/** How a rule was applied, from the prefix of its id ("wrapped.space:phone.international"). */
const PREFIX_TEXT: Readonly<Record<string, string>> = {
  repeat: "The same value was found elsewhere in the document.",
  "wrapped.space": "It was found by reading across a line break.",
  "wrapped.joined": "It was found by joining a word broken over two lines.",
  spaced: "It was found by joining letters set wide apart.",
  "ocr.unwrapped": "It was found by reading across a line break.",
  "ocr.repaired": "It was found after repairing letters that OCR often confuses with digits.",
  "ocr.squeezed": "It was found after dropping stray dots that OCR adds to numbers.",
};

const describe = (detector: Span["detector"], id: string | undefined): string => {
  const parts = (id ?? "").split(":");
  const ruleId = parts.pop();
  const how = parts.flatMap((p) => PREFIX_TEXT[p] ?? []).join(" ");
  switch (detector) {
    case "rules": {
      const rule = RULE_TEXT[ruleId ?? ""] ?? "Matched by a pattern rule.";
      return `${rule} ${how}`.trim();
    }
    case "model":
      if (how !== "")
        return `${how} The language model judged that mention to be personal data from its context.`;
      return "The language model reads the sentence and judged this to be a name, organization or place from its context. It does not use a fixed pattern.";
    case "user":
      return "It is on your list of terms to always mask.";
    case "manual":
      return "You marked this value by hand.";
  }
};

/** Why a finding exists, in words a reviewer can check. */
export function explainSpan(span: Span): Explanation {
  if (span.adjustedFrom) {
    const from = span.adjustedFrom;
    return {
      source: "You changed this box",
      detail: `The text it hides was chosen by you. Before your change it was found ${
        from.detector === "rules"
          ? `by rule ${from.ruleId ?? ""}`.trim()
          : from.detector === "model"
            ? "by the language model"
            : "by you"
      }. ${describe(from.detector, from.ruleId)}`,
      confidence: "Masked because you chose it, whatever the detectors thought.",
    };
  }
  const source =
    span.detector === "rules"
      ? `Rule ${span.ruleId ?? ""}`.trim()
      : span.detector === "model"
        ? "Language model"
        : span.detector === "user"
          ? "Your list of terms"
          : "Added by you";
  return {
    source,
    detail: describe(span.detector, span.ruleId),
    confidence:
      span.detector === "user" || span.detector === "manual"
        ? "Always masked."
        : confidenceNote(span.score, span.ruleId !== undefined && span.score >= 1),
  };
}
