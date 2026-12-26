import type { Detector } from "./detector";
import type { LoadedDocument } from "./documents";
import { mergeSpans } from "./merge";
import { OcrRulesDetector } from "./ocr/tolerant";
import { addRepeats } from "./repeats";
import { applyAllowlist, type AllowEntry } from "./allowlist";
import { RulesDetector } from "./rules";
import { LayoutRulesDetector } from "./rules/wrapped";
import type { Span } from "./types";

const RULES = new RulesDetector();
/** For text that OCR read: the same rules plus repairs for typical OCR mistakes. */
const OCR_RULES = new OcrRulesDetector();
// PDF text keeps the page's line breaks, and values can be broken by them.
const LAYOUT_RULES = new LayoutRulesDetector();

/** The rule layers for a kind of document (undefined: typed text or a text file). */
export function rulesForDocument(
  kind: LoadedDocument["kind"] | undefined,
  ocr: boolean,
): readonly Detector[] {
  // A PDF can mix scanned and digital pages, so both sets of layout repairs run on it.
  if (kind === "pdf") return ocr ? [LAYOUT_RULES, OCR_RULES] : [LAYOUT_RULES];
  return [ocr ? OCR_RULES : RULES];
}

/**
 * Analyses a text in one go, with the same steps as the workspace. If any detector fails, so does
 * the analysis: in a batch nobody would notice that one document was only half looked at.
 */
export async function analyseText(
  text: string,
  detectors: readonly Detector[],
  allow: readonly AllowEntry[],
  signal?: AbortSignal,
): Promise<Span[]> {
  const found: Span[] = [];
  for (const d of detectors) found.push(...(await d.detect(text, signal ? { signal } : {})));
  signal?.throwIfAborted();
  return addRepeats(text, applyAllowlist(text, mergeSpans(found), allow));
}
