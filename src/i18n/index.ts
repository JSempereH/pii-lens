import { useCallback, useSyncExternalStore } from "react";
import { ES } from "./es";

/**
 * The languages of the interface. English is the source: the key of every text is the English sentence
 * itself, so the code reads as what it shows and a missing translation falls back to English instead of
 * to nothing. `i18n.test.ts` checks that no text of the interface lacks its translation.
 *
 * `{0}`, `{1}` are the variable parts. Sentences written by the core (notices, warnings, errors) arrive
 * complete, with their numbers and names already in them: `t` recognizes them by their fixed parts.
 */
export type Lang = "en" | "es";
export const LANGS: readonly { readonly id: Lang; readonly name: string }[] = [
  { id: "en", name: "English" },
  { id: "es", name: "Español" },
];

const KEY = "pii-lens.language";

function initial(): Lang {
  try {
    const saved = window.localStorage.getItem(KEY);
    if (saved === "en" || saved === "es") return saved;
  } catch {
    // Without storage the browser's language decides every time.
  }
  return typeof navigator !== "undefined" && /^es\b/i.test(navigator.language) ? "es" : "en";
}

let current: Lang = initial();
const listeners = new Set<() => void>();

export const getLang = (): Lang => current;

export function setLang(lang: Lang): void {
  current = lang;
  try {
    window.localStorage.setItem(KEY, lang);
  } catch {
    // A convenience only.
  }
  listeners.forEach((l) => {
    l();
  });
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** For `toLocaleString`. */
export const locale = (lang: Lang = current): string => (lang === "es" ? "es-ES" : "en-US");

type Param = string | number;
const fill = (template: string, params: readonly Param[]): string =>
  template.replace(/\{(\d)\}/g, (whole, i: string) => String(params[Number(i)] ?? whole));

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
/** Keys with variable parts, longest fixed text first, to recognize complete sentences. */
const PATTERNS: readonly (readonly [RegExp, string])[] = Object.entries(ES)
  .filter(([key]) => key.includes("{0}"))
  .sort(([a], [b]) => b.length - a.length)
  .map(([key, value]) => [
    new RegExp(
      `^${key
        .split(/\{\d\}/)
        .map(escape)
        .join("([^]*?)")}$`,
    ),
    value,
  ]);

/** Names inside a complete sentence ("dates, organizations") are translated too. */
const part = (s: string): string =>
  s
    .split(", ")
    .map((x) => (Object.hasOwn(ES, x) ? (ES[x] ?? x) : x))
    .join(", ");

/** One known sentence, or a text that matches one with variable parts. */
function recognizeOne(text: string): string | undefined {
  if (Object.hasOwn(ES, text)) return ES[text];
  for (const [pattern, value] of PATTERNS) {
    const m = pattern.exec(text);
    if (m) return fill(value, m.slice(1).map(part));
  }
  return undefined;
}

/**
 * A complete text made by the core. Several sentences in a row are tried first: a variable part at the
 * end of one would otherwise take in the next.
 */
function recognize(text: string): string | undefined {
  if (Object.hasOwn(ES, text)) return ES[text];
  for (const m of text.matchAll(/[.] /g)) {
    const first = recognizeOne(text.slice(0, m.index + 1));
    const rest = first === undefined ? undefined : recognize(text.slice(m.index + 2));
    if (first !== undefined && rest !== undefined) return `${first} ${rest}`;
  }
  return recognizeOne(text);
}

export function translate(lang: Lang, message: string, ...params: readonly Param[]): string {
  if (lang === "en") return fill(message, params);
  // JSX keeps meaningful spaces at the ends of a text; they are not part of the key.
  const [, before = "", key = "", after = ""] = /^(\s*)([^]*?)(\s*)$/.exec(message) ?? [];
  const exact = Object.hasOwn(ES, key) ? ES[key] : undefined;
  if (exact !== undefined) return before + fill(exact, params) + after;
  if (params.length === 0) {
    const known = recognize(key);
    if (known !== undefined) return before + known + after;
  }
  return fill(message, params);
}

export type Translate = (message: string, ...params: readonly Param[]) => string;

/** The translator for the current language. The component renders again when it changes. */
export function useT(): Translate {
  const lang = useSyncExternalStore(subscribe, getLang);
  return useCallback((message, ...params) => translate(lang, message, ...params), [lang]);
}
export const useLang = (): Lang => useSyncExternalStore(subscribe, getLang);
