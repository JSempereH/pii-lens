/** Month names and abbreviations in English, Spanish, German and French. */
interface MonthEntry {
  readonly month: number;
  /** Abbreviations and words that are also common in prose need a year to count as a date. */
  readonly needsYear: boolean;
}

function build(): Map<string, MonthEntry> {
  const map = new Map<string, MonthEntry>();
  const add = (names: readonly string[], month: number, needsYear = false): void => {
    for (const name of names) map.set(name, { month, needsYear });
  };

  add(["january", "enero", "januar", "jänner", "janvier"], 1);
  add(["jan", "ene", "janv"], 1, true);
  add(["february", "febrero", "februar", "février", "fevrier"], 2);
  add(["feb", "févr", "fevr"], 2, true);
  add(["march", "marzo", "märz", "mars"], 3, false);
  add(["mar", "mär"], 3, true);
  add(["april", "abril", "avril"], 4);
  add(["apr", "abr", "avr"], 4, true);
  add(["mayo"], 5);
  add(["may", "mai"], 5, true);
  add(["june", "junio", "juni", "juin"], 6);
  add(["jun"], 6, true);
  add(["july", "julio", "juli", "juillet"], 7);
  add(["jul", "juil"], 7, true);
  add(["august", "agosto", "août", "aout"], 8);
  add(["aug", "ago"], 8, true);
  add(["september", "septiembre", "setiembre", "septembre"], 9);
  add(["sep", "sept"], 9, true);
  add(["october", "octubre", "oktober"], 10);
  add(["oct", "okt"], 10, true);
  add(["november", "noviembre", "novembre"], 11);
  add(["nov"], 11, true);
  add(["december", "diciembre", "dezember", "décembre", "decembre"], 12);
  add(["dec", "dic", "dez", "déc"], 12, true);

  // "march" is also a verb, and "mars" is a planet in French prose: both need a year.
  map.set("march", { month: 3, needsYear: true });
  map.set("mars", { month: 3, needsYear: true });
  return map;
}

export const MONTHS: ReadonlyMap<string, MonthEntry> = build();

/** Regex alternation, longest names first so "sept" wins over "sep". */
export const MONTH_ALTERNATION: string = [...MONTHS.keys()]
  .sort((a, b) => b.length - a.length)
  .join("|");

export function lookupMonth(name: string): MonthEntry | undefined {
  return MONTHS.get(name.toLowerCase());
}
