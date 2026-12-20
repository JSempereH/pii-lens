const SIZE = 5;
const CELLS = Array.from({ length: SIZE * SIZE }, (_, i) => i);

/**
 * A small black and white grid of squares that flip on and off, shown while an analysis is
 * running and its output is not there yet. Purely decorative: the text next to it says what is
 * happening. Under "reduce motion" it stays still.
 */
export function BitsLoader({ label }: { readonly label?: string }) {
  return (
    <span className="bits" role={label ? "img" : undefined} aria-label={label} aria-hidden={!label}>
      {CELLS.map((i) => {
        const x = i % SIZE;
        const y = Math.floor(i / SIZE);
        // A fixed pseudo-random delay per cell, so it looks like noise but never changes.
        const delay = (((x * 7 + y * 13 + x * y * 3) % 11) * 0.11).toFixed(2);
        return <i key={i} style={{ animationDelay: `-${delay}s` }} />;
      })}
    </span>
  );
}
