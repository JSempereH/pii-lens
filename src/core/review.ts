import { valueKey } from "./mask/operators";
import type { Span } from "./types";

/**
 * Manual review works on values, not offsets: ignoring "Madrid" ignores every
 * occurrence, and the decision survives edits to the text (offsets would not).
 */
export function reviewKey(text: string, span: Span): string {
  return `${span.type}\u0000${valueKey(span.type, text.slice(span.start, span.end))}`;
}

/** Marks spans whose value the user chose to ignore. Everything else is unchanged. */
export function applyReview(
  text: string,
  spans: readonly Span[],
  ignored: ReadonlySet<string>,
): Span[] {
  if (ignored.size === 0) return [...spans];
  return spans.map((s) => (ignored.has(reviewKey(text, s)) ? { ...s, status: "rejected" } : s));
}
