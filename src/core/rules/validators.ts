/**
 * Checksum and structure validators. All functions are pure and take already
 * normalized input (separators removed) unless stated otherwise.
 */

/** Luhn mod 10 check over a string of digits. */
export function luhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** ISO 13616 IBAN lengths for countries where the length is fixed. */
export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24,
  AE: 23,
  AL: 28,
  AT: 20,
  AZ: 28,
  BA: 20,
  BE: 16,
  BG: 22,
  BH: 22,
  BR: 29,
  BY: 28,
  CH: 21,
  CR: 22,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  DO: 28,
  EE: 20,
  EG: 29,
  ES: 24,
  FI: 18,
  FO: 18,
  FR: 27,
  GB: 22,
  GE: 22,
  GI: 23,
  GL: 18,
  GR: 27,
  GT: 28,
  HR: 21,
  HU: 28,
  IE: 22,
  IL: 23,
  IQ: 23,
  IS: 26,
  IT: 27,
  JO: 30,
  KW: 30,
  KZ: 20,
  LB: 28,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  MC: 27,
  MD: 24,
  ME: 22,
  MK: 19,
  MR: 27,
  MT: 31,
  MU: 30,
  NL: 18,
  NO: 15,
  PK: 24,
  PL: 28,
  PS: 29,
  PT: 25,
  QA: 29,
  RO: 24,
  RS: 22,
  SA: 24,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  TN: 24,
  TR: 26,
  UA: 29,
  VA: 22,
  VG: 24,
  XK: 20,
};

/** ISO 7064 mod 97-10 over an IBAN with no separators, any case. */
export function ibanChecksum(iban: string): boolean {
  const s = iban.toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    const value = code >= 65 ? String(code - 55) : ch;
    for (const digit of value) {
      remainder = (remainder * 10 + (digit.charCodeAt(0) - 48)) % 97;
    }
  }
  return remainder === 1;
}

/** Country length matches the standard (unknown countries only get a sanity range). */
export function ibanShapeOk(iban: string): boolean {
  const s = iban.toUpperCase();
  const expected = IBAN_LENGTHS[s.slice(0, 2)];
  return expected === undefined ? s.length >= 15 && s.length <= 34 : s.length === expected;
}

const DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";

/** Spanish DNI control letter. Input: 8 digits and a letter. */
export function dniLetterOk(dni: string): boolean {
  const m = /^(\d{8})([A-Za-z])$/.exec(dni);
  if (!m?.[1] || !m[2]) return false;
  return DNI_LETTERS[Number(m[1]) % 23] === m[2].toUpperCase();
}

/** Spanish NIE control letter. Input: X, Y or Z, 7 digits and a letter. */
export function nieLetterOk(nie: string): boolean {
  const m = /^([XYZxyz])(\d{7})([A-Za-z])$/.exec(nie);
  if (!m?.[1] || !m[2] || !m[3]) return false;
  const prefix = "XYZ".indexOf(m[1].toUpperCase());
  return DNI_LETTERS[Number(String(prefix) + m[2]) % 23] === m[3].toUpperCase();
}

/**
 * Spanish CIF/NIF for legal entities. Input: organization letter, 7 digits and a
 * control character (digit or letter). Letters K, L, M (special natural-person
 * NIFs) are not supported.
 */
export function cifOk(cif: string): boolean {
  const m = /^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/i.exec(cif);
  if (!m?.[1] || !m[2] || !m[3]) return false;
  const org = m[1].toUpperCase();
  const digits = m[2];
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const d = digits.charCodeAt(i) - 48;
    if (i % 2 === 1) {
      total += d;
    } else {
      const doubled = d * 2;
      total += Math.floor(doubled / 10) + (doubled % 10);
    }
  }
  const control = (10 - (total % 10)) % 10;
  const letter = "JABCDEFGHI"[control];
  const got = m[3].toUpperCase();
  if ("PQRSNW".includes(org)) return got === letter;
  if ("ABEH".includes(org)) return got === String(control);
  return got === String(control) || got === letter;
}

/**
 * German tax identification number (Steuerliche Identifikationsnummer).
 * 11 digits, first digit not 0, ISO 7064 mod 11,10 check digit, and a digit
 * distribution rule over the first ten digits.
 */
export function steuerIdOk(id: string): boolean {
  if (!/^[1-9]\d{10}$/.test(id)) return false;
  const digits = Array.from(id, (c) => c.charCodeAt(0) - 48);

  const counts = new Array<number>(10).fill(0);
  for (const d of digits.slice(0, 10)) counts[d] = (counts[d] ?? 0) + 1;
  const repeated = counts.filter((c) => c >= 2);
  if (repeated.length !== 1) return false;
  const times = repeated[0] ?? 0;
  if (times > 3) return false;
  if (times === 3) {
    const digit = counts.indexOf(3);
    for (let i = 0; i < 8; i++) {
      if (digits[i] === digit && digits[i + 1] === digit && digits[i + 2] === digit) return false;
    }
  }

  let product = 10;
  for (const d of digits.slice(0, 10)) {
    let sum = (d + product) % 10;
    if (sum === 0) sum = 10;
    product = (sum * 2) % 11;
  }
  const check = (11 - product) % 10;
  return check === digits[10];
}

/** Dotted-quad IPv4, each octet 0 to 255. */
export function ipv4Ok(ip: string): boolean {
  const parts = ip.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

/** IPv6 in any textual form, including `::` compression and an embedded IPv4 tail. */
export function ipv6Ok(ip: string): boolean {
  if (!/^[0-9a-fA-F:.]+$/.test(ip) || !ip.includes(":")) return false;

  let s = ip;
  const lastColon = s.lastIndexOf(":");
  const tail = s.slice(lastColon + 1);
  if (tail.includes(".")) {
    if (!ipv4Ok(tail)) return false;
    // An embedded IPv4 address occupies the last two 16-bit groups.
    s = s.slice(0, lastColon + 1) + "0:0";
  }

  const toGroups = (part: string): string[] => (part === "" ? [] : part.split(":"));
  const validGroup = (g: string): boolean => /^[0-9a-fA-F]{1,4}$/.test(g);

  const halves = s.split("::");
  if (halves.length > 2) return false;
  if (halves.length === 2) {
    const groups = [...toGroups(halves[0] ?? ""), ...toGroups(halves[1] ?? "")];
    // "::" stands for at least one zero group.
    return groups.length <= 7 && groups.every(validGroup);
  }
  const groups = toGroups(s);
  return groups.length === 8 && groups.every(validGroup);
}

/** Calendar check for a day within a month (leap years handled). Year optional. */
export function validDayMonth(day: number, month: number, year?: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31;
  if (month === 2 && year !== undefined) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return day <= (leap ? 29 : 28);
  }
  return day <= days;
}

/**
 * Spanish Social Security number (NUSS/NAF): province (2 digits), number (8), control (2). The control
 * is the first part modulo 97, where a number under ten million is read without its leading zero.
 */
export function nussOk(digits: string): boolean {
  const m = /^(\d{2})(\d{8})(\d{2})$/.exec(digits);
  if (!m?.[1] || !m[2]) return false;
  const province = Number(m[1]);
  if (province < 1 || (province > 53 && province !== 66)) return false;
  const n = Number(m[2]);
  const base = n < 10_000_000 ? n + province * 10_000_000 : n + province * 100_000_000;
  return base % 97 === Number(m[3]);
}

/** Position weights and control letters published by the Spanish land registry (Catastro). */
const CATASTRO_WEIGHTS = [13, 15, 12, 5, 4, 17, 9, 21, 3, 7, 1];
const CATASTRO_LETTERS = "MQWERTYUIOPASDFGHJKLBZX";

/** Spanish cadastral reference: 18 characters and two control letters, one per half. */
export function catastralOk(ref: string): boolean {
  const m = /^([0-9A-Z]{7})([0-9A-Z]{7})(\d{4})([A-Z])([A-Z])$/.exec(ref);
  if (!m) return false;
  // Letters count from A = 1 in the Spanish alphabet, where Ñ takes the place after N.
  const worth = (c: string): number =>
    /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 64 + (c > "N" ? 1 : 0);
  const control = (half: string): string | undefined => {
    let sum = 0;
    CATASTRO_WEIGHTS.forEach((w, i) => (sum += w * worth(half[i] ?? "0")));
    return CATASTRO_LETTERS[sum % 23];
  };
  const [, a = "", b = "", unit = "", first, second] = m;
  return control(a + unit) === first && control(b + unit) === second;
}
