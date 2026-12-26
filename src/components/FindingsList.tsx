import { useT } from "../i18n";
import { useState } from "react";
import type { Span } from "../core/types";
import { CONFIDENCE_LABEL, confidenceOf, ENTITY_META } from "./entity";

const MAX_ROWS = 500;
/** Rows shown before "Show all", so a long list does not push the rest of the page away. */
const FIRST_ROWS = 20;

interface Props {
  readonly text: string;
  readonly spans: readonly Span[];
  /** Ignore or restore every occurrence of this finding's value. */
  readonly onToggle?: (span: Span) => void;
}

function excerpt(value: string): string {
  const flat = value.replace(/\s+/g, " ");
  return flat.length > 36 ? `${flat.slice(0, 35)}…` : flat;
}

export function FindingsList({ text, spans, onToggle }: Props) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  if (spans.length === 0) return <p className="text-sm text-slate-500">{t("No findings.")}</p>;
  const limit = expanded ? MAX_ROWS : FIRST_ROWS;
  const shown = spans.slice(0, limit);
  return (
    <>
      <ul className="divide-y divide-white/5" aria-label={t("Findings")}>
        {shown.map((s, i) => {
          const value = text.slice(s.start, s.end);
          const confidence = confidenceOf(s.score);
          const pct = Math.round(s.score * 100);
          const ignored = s.status === "rejected";
          return (
            <li
              key={i}
              className={`flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 ${ignored ? "opacity-60" : ""}`}
              data-testid="finding"
              data-status={s.status}
            >
              <span
                className={`hl ${ENTITY_META[s.type].className} w-28 shrink-0 !px-2 text-center text-xs`}
              >
                {t(ENTITY_META[s.type].label)}
              </span>
              <span className="min-w-[9rem] flex-1">
                <span className="block truncate font-mono text-sm text-slate-200" title={value}>
                  {excerpt(value)}
                </span>
                <span className="block font-mono text-[11px] text-slate-500">
                  {s.ruleId ?? s.detector}
                </span>
              </span>
              {onToggle && (
                <button
                  type="button"
                  className="btn-ghost shrink-0 !px-3 !py-1 !text-xs"
                  title={t("Applies to every occurrence of this value")}
                  aria-label={`${ignored ? t("Mask again") : t("Ignore")} ${excerpt(value)}`}
                  onClick={() => {
                    onToggle(s);
                  }}
                >
                  {ignored ? t("Mask again") : t("Ignore")}
                </button>
              )}
              <span
                className="flex shrink-0 items-center gap-2"
                title={t("{0} confidence", t(CONFIDENCE_LABEL[confidence]))}
              >
                <progress
                  className="meter"
                  data-confidence={confidence}
                  value={pct}
                  max={100}
                  aria-label={t("Confidence {0} percent", pct)}
                />
                <span className="w-9 text-right font-mono text-xs text-slate-400">{pct}%</span>
              </span>
            </li>
          );
        })}
      </ul>
      {!expanded && spans.length > FIRST_ROWS && (
        <button
          type="button"
          className="btn-ghost mt-3 !px-3 !py-1.5 !text-xs"
          onClick={() => {
            setExpanded(true);
          }}
        >
          {t("Show all ")}
          {Math.min(spans.length, MAX_ROWS)}
          {t(" findings")}
        </button>
      )}
      {expanded && spans.length > MAX_ROWS && (
        <p className="pt-3 text-xs text-slate-500">
          {t("Showing the first ")}
          {MAX_ROWS}
          {t(" of ")}
          {spans.length}
          {t(" findings. All of them are masked.")}
        </p>
      )}
    </>
  );
}
