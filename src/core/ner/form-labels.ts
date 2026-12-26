/**
 * Labels of form fields, as they are written before a colon ("Domicilio:").
 *
 * In a form, the models can run a name into the label on the next line ("Ana Ruiz\nDomicilio"), or
 * mark the label alone. Cutting a span can leave personal data readable, so this is deliberately
 * narrow: only when the whole text from the start of the line to the colon is one of these labels. Labels that are also
 * common surnames or places ("Calle", "Page") are left out on purpose.
 */
const LABELS: ReadonlySet<string> = new Set(
  [
    // Spanish
    "nombre|nombre y apellidos|apellidos|primer apellido|segundo apellido|razon social",
    "domicilio|domicilio social|domicilio fiscal|direccion|direccion postal|codigo postal|cp|c.p.",
    "localidad|municipio|poblacion|provincia|pais|nacionalidad|lugar de nacimiento",
    "telefono|telefono movil|telefono de contacto|telefono fijo|movil|tel|tel.|tfno|tfno.|fax",
    "correo|correo electronico|email|e-mail|mail|web|pagina web",
    "dni|d.n.i.|nie|n.i.e.|nif|n.i.f.|cif|c.i.f.|dni/nie|nif/cif|dni/nif|pasaporte|documento",
    "seguridad social|numero de seguridad social|nss|naf|iban|cuenta|cuenta bancaria|numero de cuenta",
    "fecha|fecha de nacimiento|fecha de alta|fecha de ingreso|fecha de expedicion|edad|sexo",
    "estado civil|profesion|puesto|cargo|categoria|empresa|departamento|matricula",
    "expediente|numero de expediente|referencia|asunto|firma|firmado|observaciones",
    "paciente|numero de historia|historia clinica|diagnostico",
    // English
    "name|full name|first name|last name|surname|address|home address|postal address|postcode",
    "zip code|city|country|nationality|place of birth|phone|phone number|telephone|mobile",
    "date|date of birth|dob|age|sex|gender|passport|passport number|company|department",
    "position|job title|occupation|reference|subject|signature|patient|patient id|diagnosis|ssn",
    // French
    "nom|prenom|adresse|code postal|ville|pays|nationalite|telephone portable|courriel",
    "date de naissance|lieu de naissance|sexe|entreprise|objet|numero de telephone",
    // German
    "vorname|nachname|anschrift|postleitzahl|plz|wohnort|telefon|telefonnummer|mobiltelefon",
    "geburtsdatum|geburtsort|geschlecht|staatsangehorigkeit|firma|betreff|datum|unterschrift",
    // Italian and Portuguese
    "nome|cognome|indirizzo|cap|telefono cellulare|data di nascita|luogo di nascita|codice fiscale",
    "endereco|codigo-postal|telefone|telemovel|data de nascimento|nacionalidade|morada",
  ].flatMap((line) => line.split("|")),
);

const fold = (s: string): string =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The end of [start, end) without the label of the next field: `end` when there is none, and `start`
 * when the span is nothing but a label.
 */
export function endBeforeFormLabel(text: string, start: number, end: number): number {
  const line = Math.max(text.lastIndexOf("\n", end - 1), text.lastIndexOf("\r", end - 1)) + 1;
  const label = /^([^:\n\r]{1,40}):/.exec(text.slice(line, line + 41))?.[1];
  // Past the colon there is a value, and that stays covered.
  if (label === undefined || end > line + label.length + 1) return end;
  if (!LABELS.has(fold(label))) return end;
  return start + text.slice(start, Math.max(start, line)).trimEnd().length;
}
