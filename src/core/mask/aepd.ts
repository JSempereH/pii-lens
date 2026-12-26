/**
 * Partial masking of Spanish identity documents as the data protection authority (AEPD) recommends
 * for publications where people are named: name and surname plus four digits of the document, always
 * the same four, so that several publications together do not reveal the whole number.
 *
 * Source: "Orientación para la aplicación provisional de la disposición adicional séptima de la
 * LOPDGDD", https://www.aepd.es/documento/orientaciones-da7.pdf
 *
 *   DNI       12345678X     ***4567**      the 4th to 7th digits
 *   NIE       L1234567X     ****4567*      the same, the first letter is not a digit
 *   passport  ABC123456     *****3456      fewer than 7 digits: the last four characters
 *   other     XY12345678AB  *****4567***
 *   other     ABCD123XY     *****23XY
 */
export function aepd(value: string): string {
  const chars = Array.from(value).filter((c) => /[\p{L}\p{N}]/u.test(c));
  // Written for documents of nine characters or so: in a short number, four characters are most of it.
  if (chars.length < 8) return "*".repeat(chars.length);
  const digits = chars.flatMap((c, i) => (/\d/.test(c) ? [i] : []));
  const shown = new Set(digits.length >= 7 ? digits.slice(3, 7) : chars.map((_, i) => i).slice(-4));
  return chars.map((c, i) => (shown.has(i) ? c : "*")).join("");
}

/** DNI, NIE, a Spanish passport. */
const IDENTITY_DOCUMENT = /^(?:\d{8}\p{L}|[XYZL]\d{7}\p{L}|\p{L}{3}\d{6})$/iu;

/**
 * Whether a value found as an identifier is an identity document. The criterion does not cover the
 * rest (Social Security number, number plate, case number, verification code), which is hidden whole.
 */
export function isIdentityDocument(value: string): boolean {
  return IDENTITY_DOCUMENT.test(value.replace(/[^\p{L}\p{N}]/gu, ""));
}
