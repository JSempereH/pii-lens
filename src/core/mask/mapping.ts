import type { EntityType } from "../types";
import type { MaskConfig, MaskSegment } from "./operators";

/**
 * A reversible mapping from what the masked text shows to what it hid.
 *
 * Only tags ("[PERSON_1]") and substitutes (fake values) can be reversed: a bar or asterisks
 * give no way back. The mapping holds the ORIGINAL values, so it is as sensitive as the
 * original text. It lives in memory only; the user decides whether to download it. Text that
 * has been restored with it is personal data again, and text that was masked with it is
 * pseudonymized data (GDPR art. 4(5)), not anonymous.
 */
export interface MappingEntry {
  readonly placeholder: string;
  readonly original: string;
  readonly type: EntityType;
}

export function buildMapping(
  segments: readonly MaskSegment[],
  config: MaskConfig,
): readonly MappingEntry[] {
  const seen = new Map<string, MappingEntry>();
  for (const s of segments) {
    if (s.kind !== "masked" || s.type === undefined) continue;
    const kind = config[s.type].kind;
    if (kind !== "tag" && kind !== "substitute") continue;
    // The first spelling wins: "ana ruiz" and "Ana Ruiz" share one tag and restore as the first seen.
    if (!seen.has(s.output))
      seen.set(s.output, { placeholder: s.output, original: s.original, type: s.type });
  }
  return [...seen.values()];
}

export interface RestoreResult {
  readonly text: string;
  /** Placeholders found and put back, counted with repeats. */
  readonly restored: number;
  /** Tag-shaped placeholders in the text that this mapping does not know. */
  readonly unknown: readonly string[];
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const TAG_SHAPE = /\[[A-Z_]+_\d+\]/g;

/** Puts the original values back into `text` in a single pass, longest placeholder first. */
export function restore(text: string, mapping: readonly MappingEntry[]): RestoreResult {
  if (mapping.length === 0) return { text, restored: 0, unknown: tagShapes(text, new Set()) };
  const byPlaceholder = new Map(mapping.map((m) => [m.placeholder, m.original]));
  const alternatives = [...byPlaceholder.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escape)
    .join("|");
  // Letters and digits may not touch a match, so a fake "Lia" is not found inside "Julia".
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "gu");
  let restored = 0;
  const out = text.replace(re, (hit) => {
    restored++;
    return byPlaceholder.get(hit) ?? hit;
  });
  return { text: out, restored, unknown: tagShapes(text, new Set(byPlaceholder.keys())) };
}

function tagShapes(text: string, known: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(TAG_SHAPE)) if (!known.has(m[0])) found.add(m[0]);
  return [...found];
}

/** JSON for the optional download. Says what it is, so it is not mistaken for a safe file. */
export function mappingFile(mapping: readonly MappingEntry[]): string {
  return JSON.stringify(
    {
      warning:
        "This file contains the ORIGINAL personal data next to its placeholders. Treat it like the original document.",
      entries: mapping,
    },
    null,
    2,
  );
}
