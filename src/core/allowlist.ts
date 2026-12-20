import type { Span } from "./types";

/**
 * Values the tool must never flag by itself: a company's public phone number, a product
 * name that looks like a person. One entry per line: plain text (whole value, case
 * insensitive) or a regular expression written as /pattern/. Terms the user adds to the
 * "always mask" list or marks by hand still win: an allowlist only silences the
 * automatic layers (rules and model).
 */
export interface AllowEntry {
  readonly source: string;
  readonly test: (value: string) => boolean;
}

export interface ParsedAllowlist {
  readonly entries: readonly AllowEntry[];
  /** Lines that could not be used, with the reason. */
  readonly errors: readonly string[];
}

const MAX_PATTERN = 200;
const fold = (s: string): string => s.trim().toLowerCase();

export function parseAllowlist(input: string): ParsedAllowlist {
  const entries: AllowEntry[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || seen.has(line)) continue;
    seen.add(line);
    const pattern = /^\/(.+)\/$/.exec(line);
    if (pattern?.[1] !== undefined) {
      if (pattern[1].length > MAX_PATTERN) {
        errors.push(`${line.slice(0, 30)}...: pattern is longer than ${String(MAX_PATTERN)}`);
        continue;
      }
      try {
        const re = new RegExp(`^(?:${pattern[1]})$`, "iu");
        entries.push({ source: line, test: (v) => re.test(v.trim()) });
      } catch {
        errors.push(`${line}: not a valid regular expression`);
      }
    } else {
      const wanted = fold(line);
      entries.push({ source: line, test: (v) => fold(v) === wanted });
    }
  }
  return { entries, errors };
}

/** Drops automatic spans whose text is allowed. Manual and user spans are kept. */
export function applyAllowlist(
  text: string,
  spans: readonly Span[],
  entries: readonly AllowEntry[],
): Span[] {
  if (entries.length === 0) return [...spans];
  return spans.filter((s) => {
    if (s.detector === "manual" || s.detector === "user") return true;
    const value = text.slice(s.start, s.end);
    return !entries.some((e) => e.test(value));
  });
}
