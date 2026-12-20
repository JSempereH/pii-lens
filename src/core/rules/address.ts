import { group, NA, NB, type Rule } from "./types";

const NOT_MONEY_OR_UNIT =
  /^(?:euros?|eur|usd|dollars?|pounds?|gbp|chf|km|kg|pesos?|personas?|jahre|years?)$/i;

/** UK postcodes such as SW1A 1AA, M1 1AE, EC1A1BB. Uppercase only. */
export const postcodeUkRule: Rule = {
  id: "postal.uk",
  type: "ADDRESS",
  pattern: new RegExp(String.raw`${NB}[A-Z]{1,2}\d[A-Z\d]?[ ]?\d[A-Z]{2}${NA}`, "gu"),
  refine: (m) => ({ offset: 0, length: m[0].length, score: 0.8 }),
  locales: ["en"],
};

/**
 * A postal code introduced by its name, in running text or in a form: "CP 28001", "PLZ: 10115",
 * "zip code 90210", "Postcode: 19154", "**Postcode:** 46226", "with a postcode of 68111". The
 * keyword makes it safe to accept four to six digits (Spain, Germany, France, USA, Australia,
 * Switzerland, India...) and a US ZIP+4.
 */
export const postalKeywordRule: Rule = {
  id: "postal.keyword",
  type: "ADDRESS",
  pattern: new RegExp(
    String.raw`${NB}(?:C\.?P\.?|PLZ|c[oó]digo postal|Postleitzahl|code postal|zip(?: code)?|post(?:al)?[ _-]?code)[\s:*_.\-]{0,6}(?:(?:of|is|are|=)[\s:*]{1,3})?(\d{4,6}(?:-\d{4})?)${NA}`,
    "giu",
  ),
  refine: (m) => {
    const code = group(m, 1);
    return { offset: m[0].length - code.length, length: code.length, score: 0.85 };
  },
};

/** The code before its name: "within the 14213 postcode area", "10115 PLZ". */
export const postalKeywordAfterRule: Rule = {
  id: "postal.keyword-after",
  type: "ADDRESS",
  pattern: new RegExp(
    String.raw`${NB}(\d{5}(?:-\d{4})?)[ ](?:post(?:al)?[ _-]?code|zip(?: code)?|plz)${NA}`,
    "giu",
  ),
  refine: (m) => ({ offset: 0, length: group(m, 1).length, score: 0.8 }),
};

const US_STATES = new Set(
  "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(
    " ",
  ),
);
const STATE_NAMES =
  "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming";

/**
 * A US ZIP after a state or the country: "Lawrence, KS, 66046", "NY 14221", "California, 95006",
 * "Conroe, USA, 77306". The state is checked against the real list, so "AB 12345" is not a hit.
 */
export const zipUsRule: Rule = {
  id: "postal.us-zip",
  type: "ADDRESS",
  pattern: new RegExp(
    String.raw`${NB}(?:([A-Z]{2})|(${STATE_NAMES})|USA|U\.S\.A\.|US|United States),?[ ](\d{5}(?:-\d{4})?)${NA}`,
    "gu",
  ),
  refine: (m) => {
    const abbreviation = m[1];
    if (abbreviation !== undefined && !US_STATES.has(abbreviation)) return null;
    const zip = group(m, 3);
    return { offset: m[0].length - zip.length, length: zip.length, score: 0.75 };
  },
  locales: ["en"],
};

/** Canadian postal codes, "K4N 6G3". Uppercase only, and the letters Canada really uses. */
export const postcodeCaRule: Rule = {
  id: "postal.ca",
  type: "ADDRESS",
  pattern: new RegExp(
    String.raw`${NB}[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ ]?\d[ABCEGHJ-NPRSTV-Z]\d${NA}`,
    "gu",
  ),
  refine: (m) => ({ offset: 0, length: m[0].length, score: 0.8 }),
  locales: ["en"],
};

/**
 * Five digits followed by a capitalized place name: "28001 Madrid", "10115 Berlin".
 * Low confidence because any five digit number followed by a capitalized word matches.
 */
export const postalCityRule: Rule = {
  id: "postal.digits-city",
  type: "ADDRESS",
  pattern: new RegExp(
    String.raw`(?<![\p{L}\p{N}_,.\-])\d{5}[ ](\p{Lu}\p{L}+(?:[ \-]\p{Lu}\p{L}+)?)${NA}`,
    "gu",
  ),
  refine: (m) => {
    const firstWord = group(m, 1).split(/[ -]/)[0] ?? "";
    return NOT_MONEY_OR_UNIT.test(firstWord)
      ? null
      : { offset: 0, length: m[0].length, score: 0.55 };
  },
  context: {
    words: [
      "address",
      "direccion",
      "domicilio",
      "adresse",
      "anschrift",
      "wohnhaft",
      "calle",
      "rue",
      "strasse",
      "straße",
      "habite",
      "vive",
      "wohnt",
      "lives",
      "cp",
      "plz",
    ],
    before: 60,
    boost: 0.2,
  },
};

export const addressRules: readonly Rule[] = [
  postcodeUkRule,
  postcodeCaRule,
  postalKeywordRule,
  postalKeywordAfterRule,
  zipUsRule,
  postalCityRule,
];
