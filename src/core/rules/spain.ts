import { catastralOk, nussOk } from "./validators";
import { digitsOf, group, NA, NB, whole, type ContextSpec, type Rule } from "./types";

/**
 * Identifiers of Spanish administrative and court documents. DNI, NIE and CIF are in `ids.ts`.
 * The shapes without a checksum need their name next to them: on their own they are ordinary numbers.
 */

/** "nº", "n.º", "núm.", "número", "no." and a colon, between a keyword and its value. */
const NUMBER_WORD = String.raw`(?:[ \t]*(?:n[.]?[ ]?[ºo°][.]?|n[uú]m[.]?|n[uú]mero))?(?:[ \t]*:)?[ \t]*`;

/** The value is group 1, at the end of the match. */
const value = (m: RegExpExecArray, score: number) => {
  const v = group(m, 1);
  return { offset: m[0].length - v.length, length: v.length, score };
};

export const nussRule: Rule = {
  id: "id.es-nuss",
  type: "ID_NUMBER",
  // Province (2), number (8), control (2): "28/12345678/40", "28 1234567840", "281234567840".
  pattern: new RegExp(String.raw`${NB}\d{2}[ \/\-]?\d{8}[ \/\-]?\d{2}${NA}`, "gu"),
  refine: (m) => {
    if (!nussOk(digitsOf(m[0]))) return null;
    // One in 97 numbers of 12 digits passes the check by chance.
    return whole(m, /\D/.test(m[0]) ? 0.8 : 0.6);
  },
  context: {
    words: [
      "seguridad social",
      "seg. social",
      "s. social",
      "nuss",
      "nass",
      "naf",
      "afiliacion",
      "s.s.",
    ],
    before: 60,
    boost: 0.35,
  },
  locales: ["es"],
};

const VEHICLE: ContextSpec = {
  words: [
    "matricula",
    "matriculas",
    "vehiculo",
    "vehiculos",
    "turismo",
    "coche",
    "furgoneta",
    "motocicleta",
    "camion",
    "remolque",
    "automovil",
    "placa",
  ],
  before: 80,
  boost: 0.3,
};

export const plateRule: Rule = {
  id: "id.es-plate",
  type: "ID_NUMBER",
  // Since 2000: four digits and three letters without vowels, Ñ or Q.
  pattern: new RegExp(String.raw`${NB}\d{4}[ \-]?[BCDFGHJKLMNPRSTVWXYZ]{3}${NA}`, "gu"),
  // With a space it can be a quantity and a unit ("1000 KWH"), so there it needs the context.
  refine: (m) => whole(m, 0.6),
  context: VEHICLE,
  requireContext: true,
  locales: ["es"],
};

/** The same without a space, where the shape is rarely anything else. */
export const compactPlateRule: Rule = {
  id: "id.es-plate-compact",
  type: "ID_NUMBER",
  pattern: new RegExp(String.raw`${NB}\d{4}-?[BCDFGHJKLMNPRSTVWXYZ]{3}${NA}`, "gu"),
  refine: (m) => whole(m, 0.55),
  locales: ["es"],
};

/** Before 2000: province, four digits, one or two letters ("M-1234-AB"). */
export const oldPlateRule: Rule = {
  id: "id.es-plate-old",
  type: "ID_NUMBER",
  pattern: new RegExp(String.raw`${NB}[A-Z]{1,2}[ \-]\d{4}[ \-][A-Z]{1,2}${NA}`, "gu"),
  refine: (m) => whole(m, 0.6),
  context: VEHICLE,
  requireContext: true,
  locales: ["es"],
};

export const catastralRule: Rule = {
  id: "id.es-catastral",
  type: "ADDRESS",
  pattern: new RegExp(String.raw`${NB}[0-9A-Z]{7}[ ]?[0-9A-Z]{7}[ ]?\d{4}[ ]?[A-Z]{2}${NA}`, "gu"),
  refine: (m) => (catastralOk(m[0].replace(/ /g, "")) ? whole(m, 1) : null),
  locales: ["es"],
};

/** Verification code of an electronic document: whoever has it can download the original. */
export const csvRule: Rule = {
  id: "id.es-csv",
  type: "ID_NUMBER",
  pattern: new RegExp(
    String.raw`${NB}(?:c[oó]digo seguro(?: de verificaci[oó]n)?|c[oó]digo de verificaci[oó]n|cod[.] seguro|c[.]?s[.]?v[.]?)(?:[ ]?\(csv\))?[ \t]*:?[ \t]*\n?((?=[A-Z0-9_\-]*\d)[A-Z0-9_\-]{12,80})${NA}`,
    "giu",
  ),
  refine: (m) => value(m, 0.85),
  locales: ["es"],
};

export const nigRule: Rule = {
  id: "id.es-nig",
  type: "ID_NUMBER",
  // Municipality (5), court type (2), jurisdiction (1), year (4), number (7).
  pattern: new RegExp(
    String.raw`${NB}\d{5}[ .\-]?\d{2}[ .\-]?\d[ .\-]?(?:19|20)\d{2}[ .\-]?\d{7}${NA}`,
    "gu",
  ),
  refine: (m) => whole(m, 0.75),
  context: { words: ["nig", "n.i.g.", "n.i.g", "identificacion general"], before: 40, boost: 0.2 },
  locales: ["es"],
};

export const caseNumberRule: Rule = {
  id: "id.es-case",
  type: "ID_NUMBER",
  // "Expediente n.º 123/2024", "Expte. SAN-2024/00123", "Diligencias previas 45/2023", "Sentencia 8/2020".
  pattern: new RegExp(
    String.raw`${NB}(?:expedientes?(?: (?:sancionador|administrativo|disciplinario|de contrataci[oó]n))?|expte[.]?|diligencias (?:previas|urgentes)|autos|sentencia|rollo(?: de apelaci[oó]n)?|recurso(?: de (?:apelaci[oó]n|casaci[oó]n|reposici[oó]n|alzada))?|procedimiento(?: (?:ordinario|abreviado|verbal|sancionador|monitorio))?)${NUMBER_WORD}((?=[A-Z0-9\/._\-]*\d)[A-Z0-9][A-Z0-9\/._\-]{2,30}[A-Z0-9])${NA}`,
    "giu",
  ),
  refine: (m) => {
    const v = group(m, 1);
    // A year alone or a short number is not a case number ("autos 2024", "expediente 12").
    if (!v.includes("/") && digitsOf(v).length < 5) return null;
    return value(m, 0.7);
  },
  locales: ["es"],
};

/** Numbers that only their label tells apart: health card, clinical record, licence, policy, employee. */
export const labelledRule: Rule = {
  id: "id.es-labelled",
  type: "ID_NUMBER",
  pattern: new RegExp(
    String.raw`${NB}(?:historia cl[ií]nica|nhc|cip(?:a)?|tarjeta sanitaria|permiso de conducir|carn[ée] de conducir|p[oó]liza|n[.]?[ ]?[ºo°] de (?:afiliaci[oó]n|colegiado|empleado|socio|cliente|p[oó]liza)|n[uú]mero de (?:afiliaci[oó]n|colegiado|empleado|socio|cliente|p[oó]liza)|colegiado)${NUMBER_WORD}((?=[A-Z0-9\/\-]*\d{3})[A-Z0-9][A-Z0-9\/\-]{2,24}[A-Z0-9])${NA}`,
    "giu",
  ),
  refine: (m) => value(m, 0.7),
  locales: ["es"],
};

/** Words between the capitalized words of a name: "de la Fuente", "del Carmen". */
const PARTICLE = String.raw`(?:(?:de|del|la|las|los|DE|DEL|LA|LAS|LOS)[ ]){0,2}`;
const CAPITALIZED = String.raw`\p{Lu}[\p{L}'’·\-]{1,24}`;

/**
 * A street with its number: "calle de los Olmos, 12, 3.º B", "C/ San Roque 4", "AVDA. ANDALUCÍA, 7".
 * The number is required: without it "plaza de España" is mostly a place everybody knows.
 */
export const streetRule: Rule = {
  id: "address.es-street",
  type: "ADDRESS",
  pattern: new RegExp(
    String.raw`${NB}(?:[Cc]alle|CALLE|[Cc]/|[Cc]l\.|[Aa]venida|AVENIDA|[Aa]vda\.?|AVDA\.?|[Aa]v\.|[Pp]laza|PLAZA|[Pp]za\.?|PZA\.?|[Pp]aseo|PASEO|[Tt]raves[ií]a|TRAVES[IÍ]A|[Rr]onda|RONDA|[Cc]amino|CAMINO|[Cc]arretera|CARRETERA|[Cc]tra\.|[Gg]lorieta|[Cc]allej[oó]n|[Rr]ambla|RAMBLA)[ ]?${PARTICLE}${CAPITALIZED}(?:[ ]${PARTICLE}${CAPITALIZED}){0,4},?[ ](?:n[.]?[ºo°][.]?[ ]?|n[uú]m[.]?[ ]|n[uú]mero[ ])?\d{1,3}(?:[ ]?bis)?(?:,?[ ]\d{1,2}[.]?[ºª°](?:[ \-]?(?:[A-H]|izq(?:uierda|da|[.])?|dcha[.]?|derecha))?)?${NA}`,
    "gu",
  ),
  refine: (m) => whole(m, 0.85),
  locales: ["es"],
};

/** A name after a courtesy title: "D. José Rey Cano", "D.ª MARÍA DEL CARMEN VIDAL", "Doña Rocío Puig". */
export const honorificRule: Rule = {
  id: "person.es-honorific",
  type: "PERSON",
  // Two words or more, so "Vitamin D. The" and "Don Quijote" are not enough. At most four.
  pattern: new RegExp(
    String.raw`${NB}(?:D[.][ ]?[ªa]|Dª[.]?|D[.]|D[ñÑ][Aaª][.]?|D[oO][nN]|D[oO][ñÑ][aA])[ ](${CAPITALIZED}(?:[ ]${PARTICLE}${CAPITALIZED}){1,3})${NA}`,
    "gu",
  ),
  refine: (m) => value(m, 0.8),
  locales: ["es"],
};

/** Words that often stand, capitalized, right before a company name and are not part of it. */
const BEFORE_COMPANY =
  /^(?:(?:La|El|Las|Los|Un|Una|Factura|A|Al|De|Del|Con|Contra|Por|Para|Entre|Según|Desde|Hacia|Y|En|Empresa|Entidad|Mercantil|Sociedad(?![ ](?:Limitada|An[oó]nima|Cooperativa))|Compañía|Demandada|Demandante|Contratista|Cliente|Proveedor|Titular)[ ])+/iu;

/** A company with its legal form: "Talleres Meseta, S.L.", "HIJOS DE J. RUIZ S.A.U.", "Aguas del Sur SCCL". */
export const companyRule: Rule = {
  id: "org.es-company",
  type: "ORG",
  pattern: new RegExp(
    String.raw`${NB}(?:\p{Lu}[\p{L}\p{N}'’·&.\-]{0,24}[ ](?:(?:de|del|la|las|los|y|e|i|&|DE|DEL|LA|LAS|LOS|Y|E|I)[ ]){0,2}){0,5}\p{Lu}[\p{L}\p{N}'’·&\-]{1,24},?[ ](?:S\.[ ]?(?:L|A)\.(?:[ ]?(?:U|L|P|D)\.)?|S\.?[ ]?COOP\.?|S\.?[ ]?Coop\.?|SLU|SAU|SLP|SLL|SCCL|S\.C\.P\.|S\.C\.|C\.B\.|SL|SA|Sociedad (?:Limitada|An[oó]nima|Cooperativa)|SOCIEDAD (?:LIMITADA|AN[OÓ]NIMA|COOPERATIVA))${NA}`,
    "gu",
  ),
  refine: (m) => {
    const skip = BEFORE_COMPANY.exec(m[0])?.[0].length ?? 0;
    // Nothing but the legal form is left ("La Sociedad Limitada").
    if (/^(?:S\.|S[AL]|Sociedad|SOCIEDAD)/u.test(m[0].slice(skip))) return null;
    return { offset: skip, length: m[0].length - skip, score: 0.85 };
  },
  locales: ["es"],
};

/** ", de Teruel" after an institution. */
const OF_PLACE = String.raw`(?:[ ](?:de|DE|del|DEL)[ ](?:(?:la|las|los|el|La|Las|Los|El|LA|LAS|LOS|EL)[ ])?${CAPITALIZED}(?:[ ]${PARTICLE}${CAPITALIZED}){0,3})`;

/** Local administrations and courts, which place a person: "Ayuntamiento de Lugo", "Juzgado de lo Social n.º 3 de Jaén". */
export const publicBodyRule: Rule = {
  id: "org.es-public",
  type: "ORG",
  pattern: new RegExp(
    String.raw`${NB}(?:(?:(?:Excmo\.|Ilmo\.|EXCMO\.|ILMO\.)[ ])?(?:Ayuntamiento|AYUNTAMIENTO|Concello|Ajuntament|AJUNTAMENT|Diputaci[oó]n (?:Provincial|Foral)|Audiencia Provincial|AUDIENCIA PROVINCIAL|Tribunal Superior de Justicia|Registro Civil|Comisar[ií]a|Mancomunidad)${OF_PLACE}|(?:Juzgado|JUZGADO|Juzgados|Fiscal[ií]a)(?:[ ](?:de|DE)[ ](?:(?:lo|LO)[ ])?(?:Primera Instancia(?: e Instrucci[oó]n)?|PRIMERA INSTANCIA(?: E INSTRUCCI[OÓ]N)?|Instrucci[oó]n|INSTRUCCI[OÓ]N|Social|SOCIAL|Penal|PENAL|Mercantil|MERCANTIL|Contencioso[ \-]Administrativo|CONTENCIOSO[ \-]ADMINISTRATIVO|Menores|MENORES|Paz|PAZ|Familia|FAMILIA|Violencia (?:sobre|contra) la Mujer|VIOLENCIA (?:SOBRE|CONTRA) LA MUJER))?(?:[ ](?:[Nn][.]?[ ]?[ºo°][.]?|[Nn][uú]m[.]?|N[UÚ]M[.]?|[Nn][uú]mero)?[ ]?\d{1,3})?${OF_PLACE}?)${NA}`,
    "gu",
  ),
  // "el Juzgado" alone says nothing.
  refine: (m) => (m[0].includes(" ") ? whole(m, 0.85) : null),
  locales: ["es"],
};

/** Centres and associations by their first word, with a proper name after it. */
export const institutionRule: Rule = {
  id: "org.es-institution",
  type: "ORG",
  pattern: new RegExp(
    String.raw`${NB}(?:Banco|Caja Rural|Hospital(?: (?:Universitario|General|Cl[ií]nico|Comarcal|Provincial))?|Cl[ií]nica(?: Dental)?|Centro de Salud|Centro M[eé]dico|Colegio(?: P[uú]blico)?|CEIP|C\.E\.I\.P\.|IES|I\.E\.S\.|Universidad|Residencia|Fundaci[oó]n|Asociaci[oó]n(?: (?:Cultural|Deportiva|Vecinal|de Vecinos))?|Cooperativa|Farmacia|Notar[ií]a|Gestor[ií]a|Asesor[ií]a|Bufete|Editorial|Restaurante|Hotel)[ ](?:de[ ])?(?:(?:la|las|los|el|La|Las|Los|El|del)[ ])?(${CAPITALIZED}(?:[ ]${PARTICLE}${CAPITALIZED}){0,3})${NA}`,
    "gu",
  ),
  // Public bodies nobody is a customer or patient of.
  refine: (m) =>
    /^Banco (?:de España|Central|Mundial|Europeo)/u.test(m[0]) ? null : whole(m, 0.7),
  locales: ["es"],
};

export const spainRules: readonly Rule[] = [
  nussRule,
  plateRule,
  compactPlateRule,
  oldPlateRule,
  catastralRule,
  csvRule,
  nigRule,
  caseNumberRule,
  labelledRule,
  streetRule,
  honorificRule,
  companyRule,
  publicBodyRule,
  institutionRule,
];
