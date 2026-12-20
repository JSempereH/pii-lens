import { ipv4Ok, ipv6Ok } from "./validators";
import { digitsOf, fitDigits, NA, NB, whole, type Rule } from "./types";

const TRAILING_URL_PUNCT = /[.,;:!?'"\]}>]/;

export const emailRule: Rule = {
  id: "email.basic",
  type: "EMAIL",
  // Lengths are bounded (RFC 5321: local part 64, label 63) so scanning stays linear.
  pattern: new RegExp(
    String.raw`${NB}[\p{L}\p{N}._%+\-]{1,64}@[\p{L}\p{N}\-]{1,63}(?:\.[\p{L}\p{N}\-]{1,63}){0,8}\.\p{L}{2,24}${NA}`,
    "gu",
  ),
  refine: (m) => whole(m, 0.97),
};

export const urlRule: Rule = {
  id: "url.scheme-or-www",
  type: "URL",
  pattern: new RegExp(
    String.raw`(?<![\p{L}\p{N}_@])(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"']+`,
    "giu",
  ),
  refine: (m) => {
    let url = m[0];
    for (;;) {
      const last = url.slice(-1);
      if (last !== "" && TRAILING_URL_PUNCT.test(last)) url = url.slice(0, -1);
      else if (last === ")" && !url.includes("(")) url = url.slice(0, -1);
      else break;
    }
    const host = url.replace(/^(?:https?:\/\/|ftp:\/\/)/i, "").split(/[/?#]/)[0] ?? "";
    if (!host.includes(".") && !/^localhost(?::\d+)?$/i.test(host)) return null;
    return { offset: 0, length: url.length, score: 0.98 };
  },
};

const MASK_OCTETS = new Set([255, 254, 252, 248, 240, 224, 192, 128, 0]);

/** 255.255.255.0, 255.255.0.0, 0.0.0.0 and the broadcast address: network settings, not people. */
function isNetworkConstant(ip: string): boolean {
  const o = ip.split(".").map(Number);
  if (o.every((n) => n === 0) || o.every((n) => n === 255)) return true;
  // A netmask is ones followed by zeros: once an octet is below 255 every later one is 0 or a mask step.
  return (
    o[0] === 255 &&
    o.every((n) => MASK_OCTETS.has(n)) &&
    o.every((n, i) => i === 0 || (o[i - 1] ?? 0) === 255 || n === 0)
  );
}

export const ipv4Rule: Rule = {
  id: "ip.v4",
  type: "IP",
  pattern: new RegExp(
    String.raw`(?<![\p{L}\p{N}_.])(?:\d{1,3}\.){3}\d{1,3}(?![\p{L}\p{N}_]|\.\d)`,
    "gu",
  ),
  refine: (m) => (ipv4Ok(m[0]) && !isNetworkConstant(m[0]) ? whole(m, 0.9) : null),
};

export const ipv6Rule: Rule = {
  id: "ip.v6",
  type: "IP",
  pattern: new RegExp(String.raw`(?<![\p{L}\p{N}_:.])[0-9a-fA-F:.]{3,45}(?![\p{L}\p{N}_:])`, "gu"),
  refine: (m) => {
    let ip = m[0];
    while (ip.endsWith(".") || (ip.endsWith(":") && !ip.endsWith("::"))) ip = ip.slice(0, -1);
    return ipv6Ok(ip) ? { offset: 0, length: ip.length, score: 0.9 } : null;
  },
};

/** Words that introduce a phone number, in the supported languages. */
const PHONE_WORDS = [
  "tel",
  "tel.",
  "phone",
  "mobile",
  "cell",
  "fax",
  "telefono",
  "telefon",
  "movil",
  "handy",
  "mobil",
  "rufnummer",
  "telephone",
  "portable",
  "appeler",
  "appelez",
  "llamar",
  "llame",
  "call",
  "whatsapp",
];

const NOT_PHONE_PREFIX = String.raw`(?<![\p{L}\p{N}_+.\-/])`;

function trimToDigit(raw: string, length: number): number {
  let end = length;
  while (end > 0 && !/\d/.test(raw.charAt(end - 1))) end--;
  return end;
}

/** International format: `+CC ...` or `00CC ...`, 8 to 15 digits (E.164 maximum). */
export const phoneIntlRule: Rule = {
  id: "phone.international",
  type: "PHONE",
  pattern: new RegExp(String.raw`(?<![\p{L}\p{N}_+])(?:\+|00)\d[\d ()./\-]{6,20}\d`, "gu"),
  refine: (m) => {
    const raw = m[0];
    const prefixLen = raw.startsWith("+") ? 1 : 2;
    const max = 15 + (prefixLen === 2 ? 2 : 0);
    const length = trimToDigit(raw, digitsOf(raw).length > max ? fitDigits(raw, max) : raw.length);
    const digits = digitsOf(raw.slice(0, length));
    const national = prefixLen === 2 ? digits.slice(2) : digits;
    if (national.length < 8 || national.length > 15) return null;
    if (national.startsWith("34")) {
      const rest = national.slice(2);
      const valid = rest.length === 9 && /^[6-9]/.test(rest);
      return { offset: 0, length, score: valid ? 0.95 : 0.6 };
    }
    return { offset: 0, length, score: 0.85 };
  },
};

/** Spanish national numbers: nine digits starting with 6, 7, 8 or 9. */
export const phoneEsRule: Rule = {
  id: "phone.es-national",
  type: "PHONE",
  pattern: new RegExp(
    String.raw`${NOT_PHONE_PREFIX}[6-9]\d{2}(?:([ .\-]?)\d{3}\1\d{3}|([ .\-]?)\d{2}\2\d{2}\2\d{2})${NA}`,
    "gu",
  ),
  refine: (m) => (/^[67]/.test(m[0]) ? whole(m, 0.8) : whole(m, 0.7)),
  locales: ["es"],
  context: { words: PHONE_WORDS },
};

/** French national numbers: 0 and a digit 1 to 9, then four pairs ("06 12 34 56 78"). */
export const phoneFrRule: Rule = {
  id: "phone.fr-national",
  type: "PHONE",
  pattern: new RegExp(String.raw`${NOT_PHONE_PREFIX}0[1-9]([ .\-]?)\d{2}(?:\1\d{2}){3}${NA}`, "gu"),
  refine: (m) => whole(m, /^0[67]/.test(m[0]) ? 0.8 : 0.7),
  locales: ["fr"],
  context: { words: PHONE_WORDS },
};

/**
 * Loose digit strings are not phone numbers on their own (order numbers, ids). After a
 * word like "phone" or "teléfono" they almost always are, so this rule needs the word.
 */
export const phoneContextRule: Rule = {
  id: "phone.context-digits",
  type: "PHONE",
  pattern: new RegExp(String.raw`${NOT_PHONE_PREFIX}\+?\d(?:[ .\-]?\d){6,13}${NA}`, "gu"),
  refine: (m) => {
    const digits = digitsOf(m[0]).length;
    return digits >= 7 && digits <= 14 ? whole(m, 0.7) : null;
  },
  context: { words: PHONE_WORDS, before: 20 },
  requireContext: true,
};

/** National numbers with a leading trunk 0 (Germany, UK and others), 9 to 13 digits. */
export const phoneTrunkRule: Rule = {
  id: "phone.trunk-zero",
  type: "PHONE",
  pattern: new RegExp(
    String.raw`${NOT_PHONE_PREFIX}\(?0\d{2,5}\)?[ /.\-]?\d{3,9}(?:[ .\-]\d{2,5}){0,2}${NA}`,
    "gu",
  ),
  refine: (m) => {
    const raw = m[0];
    const length = trimToDigit(raw, digitsOf(raw).length > 13 ? fitDigits(raw, 13) : raw.length);
    const count = digitsOf(raw.slice(0, length)).length;
    return count >= 9 && count <= 13 ? { offset: 0, length, score: 0.75 } : null;
  },
};

/** North American numbers, with or without +1. */
export const phoneUsRule: Rule = {
  id: "phone.nanp",
  type: "PHONE",
  pattern: new RegExp(
    String.raw`${NOT_PHONE_PREFIX}(?:\+?1[ .\-]?)?\(?[2-9]\d{2}\)?[ .\-]\d{3}[ .\-]\d{4}${NA}`,
    "gu",
  ),
  refine: (m) => whole(m, 0.8),
  locales: ["en"],
  context: { words: PHONE_WORDS },
};

export const contactRules: readonly Rule[] = [
  emailRule,
  urlRule,
  ipv4Rule,
  ipv6Rule,
  phoneIntlRule,
  phoneEsRule,
  phoneFrRule,
  phoneTrunkRule,
  phoneUsRule,
  phoneContextRule,
];
