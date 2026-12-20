import type { Span } from "./types";

/**
 * Moves spans from `before` to the edited text `after`, for the common case of one contiguous edit
 * (typing, deleting, pasting). Spans entirely before the edit stay, spans entirely after it shift,
 * and spans the edit touches are dropped. Used to keep slow detector results on screen while a
 * fresh analysis is still running, so findings do not vanish with every keystroke.
 */
export function remapSpans(before: string, after: string, spans: readonly Span[]): Span[] {
  if (before === after) return [...spans];
  const shortest = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shortest && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) {
    suffix++;
  }
  const editEnd = before.length - suffix;
  const delta = after.length - before.length;
  const out: Span[] = [];
  for (const span of spans) {
    if (span.end <= prefix) out.push(span);
    else if (span.start >= editEnd)
      out.push({ ...span, start: span.start + delta, end: span.end + delta });
  }
  return out;
}
