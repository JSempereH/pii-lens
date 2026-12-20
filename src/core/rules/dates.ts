import { validDayMonth } from "./validators";
import { group, NA, NB, type Rule, type RuleHit } from "./types";
import { lookupMonth, MONTH_ALTERNATION } from "./months";

const SP = String.raw`[ \u00A0]`;
/** After a numeric date: not followed by more digits or by another separator and digit. */
const NA_NUM = String.raw`(?![\p{L}\p{N}_]|[/.\-]\d)`;
const NB_NUM = String.raw`(?<![\p{L}\p{N}_./\-])`;

function plausibleYear(year: number): boolean {
  return year >= 1900 && year <= 2100;
}

/** 14/03/1985, 14.03.85, 3-4-2020. Day first, with month first accepted when unambiguous. */
export const dateNumericRule: Rule = {
  id: "date.numeric",
  type: "DATE",
  pattern: new RegExp(
    String.raw`${NB_NUM}(\d{1,2})([/.\-])(\d{1,2})\2(\d{4}|\d{2})${NA_NUM}`,
    "gu",
  ),
  refine: (m): RuleHit | null => {
    const a = Number(group(m, 1));
    const b = Number(group(m, 3));
    const yearText = group(m, 4);
    const year = Number(yearText);
    const fourDigit = yearText.length === 4;
    if (fourDigit && !plausibleYear(year)) return null;
    const y = fourDigit ? year : undefined;
    const ok = validDayMonth(a, b, y) || validDayMonth(b, a, y);
    if (!ok) return null;
    return { offset: 0, length: m[0].length, score: fourDigit ? 0.9 : 0.6 };
  },
};

/** 1985-03-14, 2020/4/3. */
export const dateIsoRule: Rule = {
  id: "date.iso",
  type: "DATE",
  pattern: new RegExp(
    String.raw`${NB_NUM}(\d{4})([/.\-])(\d{1,2})\2(\d{1,2})(?![\p{N}_]|[/.\-]\d)`,
    "gu",
  ),
  refine: (m): RuleHit | null => {
    const year = Number(group(m, 1));
    if (!plausibleYear(year)) return null;
    if (!validDayMonth(Number(group(m, 4)), Number(group(m, 3)), year)) return null;
    return { offset: 0, length: m[0].length, score: 0.9 };
  },
};

/** 3 de abril de 2025, 14. März 1985, 3rd of May 2020, 5 Jan 2021, 1er mars 1990. */
export const dateTextDmyRule: Rule = {
  id: "date.text-dmy",
  type: "DATE",
  pattern: new RegExp(
    String.raw`(?<![\p{L}\p{N}_.])(\d{1,2})(?:\.|º|st|nd|rd|th|er)?${SP}?(?:(?:de|of|del)${SP}+)?(${MONTH_ALTERNATION})\.?(?:,?${SP}+(?:de${SP}+|del${SP}+)?(\d{4}))?${NA}`,
    "giu",
  ),
  refine: (m): RuleHit | null => {
    const entry = lookupMonth(group(m, 2));
    if (!entry) return null;
    const yearText = group(m, 3);
    const year = yearText === "" ? undefined : Number(yearText);
    if (year !== undefined && !plausibleYear(year)) return null;
    if (!validDayMonth(Number(group(m, 1)), entry.month, year)) return null;
    if (year === undefined) {
      if (entry.needsYear) return null;
      // Do not swallow a sentence-ending period.
      const length = m[0].endsWith(".") ? m[0].length - 1 : m[0].length;
      return { offset: 0, length, score: 0.8 };
    }
    return { offset: 0, length: m[0].length, score: 0.9 };
  },
};

/** April 3, 1990 and May 5th 2020. The year is required. */
export const dateTextMdyRule: Rule = {
  id: "date.text-mdy",
  type: "DATE",
  pattern: new RegExp(
    String.raw`${NB}(${MONTH_ALTERNATION})\.?${SP}+(\d{1,2})(?:st|nd|rd|th)?,?${SP}+(\d{4})${NA}`,
    "giu",
  ),
  refine: (m): RuleHit | null => {
    const entry = lookupMonth(group(m, 1));
    const year = Number(group(m, 3));
    if (!entry || !plausibleYear(year)) return null;
    if (!validDayMonth(Number(group(m, 2)), entry.month, year)) return null;
    return { offset: 0, length: m[0].length, score: 0.9 };
  },
};

/** Month names that are also common words: only read as a month when written with a capital. */
const AMBIGUOUS_MONTHS = new Set(["march", "may", "mars", "mai"]);

/** Januar 2033, enero de 2025, March 2020. Month and year only, so less certain than a full date. */
export const dateMonthYearRule: Rule = {
  id: "date.month-year",
  type: "DATE",
  pattern: new RegExp(
    String.raw`${NB}(${MONTH_ALTERNATION})${SP}+(?:(?:de|del)${SP}+)?(\d{4})${NA}`,
    "giu",
  ),
  refine: (m): RuleHit | null => {
    const name = group(m, 1);
    const entry = lookupMonth(name);
    if (!entry || !plausibleYear(Number(group(m, 2)))) return null;
    const lower = name.toLowerCase();
    // Abbreviations ("Jan 2020") are fine with a year, but plain-word months need a capital.
    if (AMBIGUOUS_MONTHS.has(lower) && name !== name.charAt(0).toUpperCase() + name.slice(1))
      return null;
    return { offset: 0, length: m[0].length, score: 0.7 };
  },
};

export const dateRules: readonly Rule[] = [
  dateNumericRule,
  dateIsoRule,
  dateTextDmyRule,
  dateTextMdyRule,
  dateMonthYearRule,
];
