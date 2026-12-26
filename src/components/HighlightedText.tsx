import { useT } from "../i18n";
import type { Span } from "../core/types";
import { CONFIDENCE_LABEL, confidenceOf, ENTITY_META } from "./entity";

interface Props {
  readonly text: string;
  /** Non-overlapping spans, sorted by start (the output of mergeSpans). */
  readonly spans: readonly Span[];
}

export function HighlightedText({ text, spans }: Props) {
  const t = useT();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  spans.forEach((span, i) => {
    if (span.start < cursor) return;
    if (span.start > cursor) parts.push(text.slice(cursor, span.start));
    const meta = ENTITY_META[span.type];
    const confidence = confidenceOf(span.score);
    parts.push(
      <mark
        key={i}
        className={`hl hl-in ${meta.className} ${span.status === "rejected" ? "hl-rejected" : ""}`}
        data-testid="highlight"
        data-type={span.type}
        data-confidence={confidence}
        data-status={span.status}
        title={t(
          "{0}{1}, {2} confidence ({3}%)",
          span.status === "rejected" ? t("Ignored. ") : "",
          t(meta.label),
          t(CONFIDENCE_LABEL[confidence]).toLowerCase(),
          Math.round(span.score * 100),
        )}
      >
        {text.slice(span.start, span.end)}
      </mark>,
    );
    cursor = span.end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}
