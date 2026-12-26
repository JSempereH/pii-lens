import { addressRules } from "./address";
import { contactRules } from "./contact";
import { dateRules } from "./dates";
import { financialRules } from "./financial";
import { idRules } from "./ids";
import { spainRules } from "./spain";
import type { Locale, Rule } from "./types";

/**
 * The rule registry. Every rule declares its id, entity type and, when it is specific
 * to some languages, `locales`. Adding a language means adding rules with that locale
 * to a pack below, not editing the engine.
 */
export const RULES: readonly Rule[] = [
  ...contactRules,
  ...financialRules,
  ...idRules,
  ...spainRules,
  ...dateRules,
  ...addressRules,
];

/**
 * The rules for a set of languages: every language independent rule plus the ones
 * tagged with one of `locales`. The app uses all of them by default, because a
 * document in one language often contains names and numbers from another.
 */
export function rulesFor(locales: readonly Locale[], rules: readonly Rule[] = RULES): Rule[] {
  return rules.filter((r) => r.locales === undefined || r.locales.some((l) => locales.includes(l)));
}
