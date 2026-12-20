/**
 * Plans overlapping windows over a sequence of words so that texts longer than
 * the model's context are analysed completely instead of being truncated.
 * Silent truncation would leave the tail of a document unscanned, which for a
 * PII tool is the worst possible failure, so every word gets at least one window.
 */
export interface Window {
  /** Index of the first word in the window. */
  readonly first: number;
  /** Index one past the last word in the window. */
  readonly end: number;
}

export interface WindowPlan {
  readonly windows: readonly Window[];
  /** For each word, the index of the window whose prediction should be used. */
  readonly owner: readonly number[];
}

/**
 * @param tokenCounts word piece count per word (a word with zero pieces is allowed)
 * @param maxTokens   budget per window, excluding the [CLS] and [SEP] specials
 * @param overlap     approximate number of tokens shared by consecutive windows
 */
export function planWindows(
  tokenCounts: readonly number[],
  maxTokens: number,
  overlap: number,
): WindowPlan {
  if (maxTokens < 1) throw new RangeError("maxTokens must be positive");
  const n = tokenCounts.length;
  // A single huge word is clipped to the budget; its first pieces decide its label.
  const counts = tokenCounts.map((c) => Math.min(c, maxTokens));
  const windows: Window[] = [];

  let first = 0;
  while (first < n) {
    let end = first;
    let used = 0;
    while (end < n && used + (counts[end] ?? 0) <= maxTokens) {
      used += counts[end] ?? 0;
      end++;
    }
    if (end === first) end = first + 1; // unreachable after clipping, kept as a guard
    windows.push({ first, end });
    if (end >= n) break;

    // Step back so the next window starts roughly `overlap` tokens before `end`.
    let next = end;
    let shared = 0;
    while (next > first + 1 && shared + (counts[next - 1] ?? 0) <= overlap) {
      shared += counts[next - 1] ?? 0;
      next--;
    }
    first = next;
  }

  // Each word is owned by the window where it sits farthest from an edge,
  // because transformer predictions are least reliable near the window border.
  const owner = new Array<number>(n).fill(0);
  const best = new Array<number>(n).fill(-1);
  windows.forEach((w, wi) => {
    let before = 0;
    let total = 0;
    for (let i = w.first; i < w.end; i++) total += counts[i] ?? 0;
    for (let i = w.first; i < w.end; i++) {
      const c = counts[i] ?? 0;
      const margin = Math.min(before, total - before - c);
      if (margin > (best[i] ?? -1)) {
        best[i] = margin;
        owner[i] = wi;
      }
      before += c;
    }
  });

  return { windows, owner };
}
