import type { EntityType } from "../types";
import { IBAN_LENGTHS } from "../rules/validators";

/**
 * Coherent substitutes: realistic fake values that keep a document readable.
 *
 * Properties (all tested):
 * - Deterministic for (seed, type, value): the same value always gets the same
 *   substitute, so a name repeated ten times stays one fictional person.
 * - Different values get different substitutes (the caller retries on collision).
 * - Format preserving where it matters (IBAN and cards stay checksum-valid,
 *   phone and ID numbers keep their shape), so downstream parsers still work.
 * - Safe ranges: example.org, RFC 5737 and RFC 3849 documentation addresses.
 *
 * Substitution is pseudonymization at best. If the seed is kept, someone can
 * regenerate the mapping; the app uses a random seed per session and never
 * stores it. Quasi-identifiers left in the text can still re-identify people.
 */

/** FNV-1a 32 bit, to turn a string into a PRNG seed. */
function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32. */
export function rng(seed: string): () => number {
  let a = hash32(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = [
  "Alma",
  "Bruno",
  "Clara",
  "Dario",
  "Elena",
  "Felix",
  "Greta",
  "Hugo",
  "Irene",
  "Jonas",
  "Kira",
  "Leon",
  "Marta",
  "Nico",
  "Olga",
  "Pablo",
  "Quinn",
  "Rosa",
  "Sven",
  "Talia",
  "Uma",
  "Victor",
  "Wanda",
  "Xavier",
  "Yara",
  "Zoe",
  "Ines",
  "Mateo",
  "Lena",
  "Omar",
];
const LAST = [
  "Alder",
  "Brook",
  "Castell",
  "Delgado",
  "Eberle",
  "Fontaine",
  "Garrido",
  "Hartmann",
  "Ibarra",
  "Jansen",
  "Keller",
  "Lindgren",
  "Montoya",
  "Novak",
  "Orsini",
  "Pereira",
  "Quintero",
  "Reyes",
  "Sandoval",
  "Thorne",
  "Urbina",
  "Vogel",
  "Weiss",
  "Yates",
  "Zamora",
];
const ORG_A = [
  "Northwind",
  "Blueharbor",
  "Silverline",
  "Oakridge",
  "Redwood",
  "Lumina",
  "Cascade",
  "Meridian",
  "Altavista",
  "Greenfield",
];
const ORG_B = [
  "Partners",
  "Systems",
  "Logistics",
  "Labs",
  "Consulting",
  "Holdings",
  "Foods",
  "Networks",
  "Studio",
  "Trading",
];
const LEGAL = /\b(GmbH|AG|S\.?L\.?|S\.?A\.?|Inc\.?|Ltd\.?|LLC|B\.?V\.?|SAS|SARL)\s*$/i;
const PLACES = [
  "Valleverde",
  "Port Aurelia",
  "Neustadt am Bach",
  "Riverton",
  "San Aurelio",
  "Lindenau",
  "Montclair Heights",
  "Ostenfeld",
  "Villanueva del Sol",
  "Ashbourne",
  "Kleinberg",
  "Costa Dorada Norte",
];

const pick = <T>(list: readonly T[], r: () => number): T =>
  list[Math.floor(r() * list.length)] as T;
const digit = (r: () => number): string => String(Math.floor(r() * 10));
const upper = (r: () => number): string => String.fromCharCode(65 + Math.floor(r() * 26));

function matchCase(original: string, fake: string): string {
  const letters = original.replace(/[^\p{L}]/gu, "");
  return letters.length > 1 && letters === letters.toUpperCase() ? fake.toUpperCase() : fake;
}

/** Replaces digits by digits and letters by letters, keeping everything else. */
function shapePreserving(original: string, r: () => number, keep = 0): string {
  let seenKept = 0;
  return Array.from(original)
    .map((c) => {
      if (/\d/.test(c)) return seenKept++ < keep ? c : digit(r);
      if (/\p{Lu}/u.test(c)) return seenKept++ < keep ? c : upper(r);
      if (/\p{Ll}/u.test(c)) return String.fromCharCode(97 + Math.floor(r() * 26));
      return c;
    })
    .join("");
}

function mod97(digits: string): number {
  let rem = 0;
  for (const ch of digits) rem = (rem * 10 + (ch.charCodeAt(0) - 48)) % 97;
  return rem;
}

function fakeIban(original: string, r: () => number): string | null {
  const compact = original.replace(/\s+/g, "").toUpperCase();
  const country = compact.slice(0, 2);
  const length = IBAN_LENGTHS[country];
  if (length === undefined || compact.length !== length) return null;
  let bban = "";
  for (let i = 4; i < length; i++) bban += /\d/.test(compact[i] ?? "") ? digit(r) : upper(r);
  const numeric = (s: string): string =>
    Array.from(s, (c) => (c >= "A" ? String(c.charCodeAt(0) - 55) : c)).join("");
  const check = String(98 - mod97(numeric(bban + country + "00"))).padStart(2, "0");
  const fake = country + check + bban;
  // Reapply the original grouping.
  let i = 0;
  return Array.from(original, (c) => (/\s/.test(c) ? c : (fake[i++] ?? c))).join("");
}

function luhnCheckDigit(body: string): string {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    let d = body.charCodeAt(body.length - 1 - i) - 48;
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return String((10 - (sum % 10)) % 10);
}

function fakeCard(original: string, r: () => number): string | null {
  const digits = original.replace(/\D/g, "");
  if (digits.length < 12 || digits.length > 19) return null;
  let body = "400000";
  while (body.length < digits.length - 1) body += digit(r);
  const fake = body + luhnCheckDigit(body);
  let i = 0;
  return Array.from(original, (c) => (/\d/.test(c) ? (fake[i++] ?? c) : c)).join("");
}

function fakePhone(original: string, r: () => number): string {
  return shapePreserving(original, r, original.trim().startsWith("+") ? 2 : 0);
}

function fakeIp(original: string, r: () => number): string {
  if (original.includes(":")) return `2001:db8::${Math.floor(r() * 0xffff).toString(16)}`;
  const net = pick(["192.0.2", "198.51.100", "203.0.113"], r);
  return `${net}.${String(1 + Math.floor(r() * 253))}`;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Shifts numeric dates (dd/mm/yyyy, mm/dd/yyyy, yyyy-mm-dd) by a seeded number of days. */
function fakeDate(original: string, r: () => number): string | null {
  const m = /^(\d{1,4})([./-])(\d{1,2})\2(\d{1,4})$/.exec(original.trim());
  if (!m) return null;
  const [, a, sep, b, c] = m as unknown as [string, string, string, string, string];
  const isoLike = a.length === 4;
  const year = Number(isoLike ? a : c);
  const first = Number(isoLike ? b : a);
  const second = Number(isoLike ? c : b);
  // Month first only when the first number cannot be a day (>12 is a day), else assume day first.
  const monthFirst = !isoLike && second > 12 && first <= 12;
  const month = isoLike ? first : monthFirst ? first : second;
  const day = isoLike ? second : monthFirst ? second : first;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) return null;
  const shift = (r() < 0.5 ? -1 : 1) * (7 + Math.floor(r() * 358));
  date.setUTCDate(date.getUTCDate() + shift);
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const mm = pad2(date.getUTCMonth() + 1);
  const dd = pad2(date.getUTCDate());
  const [p1, p2, p3] = isoLike ? [y, mm, dd] : monthFirst ? [mm, dd, y] : [dd, mm, y];
  const out = [p1, p2, p3].join(sep);
  // Keep two-digit years two digits.
  return c.length === 2 && !isoLike ? out.slice(0, -4) + out.slice(-2) : out;
}

/**
 * Returns a fake value, or null when this type or shape has no safe substitute
 * (the caller then falls back to a tag).
 */
export function makeSubstitute(
  type: EntityType,
  original: string,
  seed: string,
  attempt: number,
): string | null {
  const r = rng(`${seed}|${type}|${original.normalize("NFKC").toLowerCase()}|${String(attempt)}`);
  switch (type) {
    case "PERSON": {
      const words = original.trim().split(/\s+/).length;
      const fake = words === 1 ? pick(FIRST, r) : `${pick(FIRST, r)} ${pick(LAST, r)}`;
      return matchCase(original, fake);
    }
    case "ORG": {
      const legal = LEGAL.exec(original)?.[1];
      const base = `${pick(ORG_A, r)} ${pick(ORG_B, r)}`;
      return matchCase(original, legal ? `${base} ${legal}` : base);
    }
    case "ADDRESS":
      return matchCase(original, pick(PLACES, r));
    case "EMAIL":
      return `${pick(FIRST, r).toLowerCase()}.${pick(LAST, r).toLowerCase()}${String(Math.floor(r() * 90) + 10)}@example.org`;
    case "PHONE":
      return fakePhone(original, r);
    case "IBAN":
      return fakeIban(original, r);
    case "CREDIT_CARD":
      return fakeCard(original, r);
    case "ID_NUMBER":
      return shapePreserving(original, r);
    case "IP":
      return fakeIp(original, r);
    case "URL":
      return `https://example.org/${Math.floor(r() * 0xffffff)
        .toString(16)
        .padStart(6, "0")}`;
    case "DATE":
      return fakeDate(original, r);
    case "CUSTOM":
      return null;
  }
}
