import { useT } from "../i18n";
import { useState } from "react";
import { parseAllowlist, type ParsedAllowlist } from "../core/allowlist";
import { parseTerms, type Term } from "../core/terms";
import { ENTITY_TYPES, type EntityType } from "../core/types";
import { ENTITY_META } from "./entity";

interface Props {
  /** Text currently selected in the input (empty when none). */
  readonly selection: string;
  readonly manualTerms: readonly Term[];
  readonly userTerms: readonly Term[];
  readonly onMark: (text: string, type: EntityType) => void;
  readonly onRemoveManual: (term: Term) => void;
  readonly onSetUserTerms: (terms: Term[]) => void;
  readonly allowErrors: readonly string[];
  /** Allowlist in use, one entry per line, to start editing from. */
  readonly allowSource: string;
  readonly onSetAllowlist: (allow: ParsedAllowlist) => void;
  readonly readOnlyInput?: boolean;
}

/** Any type can be added by hand. CUSTOM is last in the list. */
const ADDABLE: readonly EntityType[] = ENTITY_TYPES;

function TypeSelect({
  id,
  value,
  onChange,
  label,
}: {
  readonly id: string;
  readonly value: EntityType;
  readonly onChange: (t: EntityType) => void;
  readonly label: string;
}) {
  const t = useT();
  return (
    <select
      id={id}
      aria-label={label}
      className="field"
      value={value}
      onChange={(e) => {
        onChange(e.target.value as EntityType);
      }}
    >
      {ADDABLE.map((type) => (
        <option key={type} value={type}>
          {t(ENTITY_META[type].label)}
        </option>
      ))}
    </select>
  );
}

/** Add what the detectors missed: from a selection, or as a list of terms. */
export function ReviewPanel(p: Props) {
  const t = useT();
  const [markType, setMarkType] = useState<EntityType>("CUSTOM");
  const [listType, setListType] = useState<EntityType>("CUSTOM");
  const [draft, setDraft] = useState(p.userTerms.map((t) => t.text).join("\n"));
  const [allowDraft, setAllowDraft] = useState(p.allowSource);
  const trimmed = p.selection.trim();

  return (
    <section className="glass p-5" aria-label={t("Add what was missed")} data-testid="review-panel">
      <h3 className="text-sm font-semibold text-white">{t("Add what was missed")}</h3>
      <p className="mt-1 text-sm leading-6 text-slate-400">
        {t(
          "Select text in the box above and mark it, or list terms to always mask. Each term is masked everywhere it appears, as a whole word, ignoring case.",
        )}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <TypeSelect
          id="mark-type"
          label={t("Type for the selection")}
          value={markType}
          onChange={setMarkType}
        />
        <button
          type="button"
          className="btn-ghost !px-4 !py-2"
          disabled={trimmed.length < 2}
          onClick={() => {
            p.onMark(trimmed, markType);
          }}
        >
          {trimmed.length < 2
            ? t("Select text to mark it")
            : t("Mark “{0}”", trimmed.length > 24 ? `${trimmed.slice(0, 23)}…` : trimmed)}
        </button>
      </div>

      {p.manualTerms.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label={t("Marked terms")}>
          {p.manualTerms.map((term) => (
            <li
              key={`${term.type}:${term.text}`}
              className={`hl ${ENTITY_META[term.type].className} !py-1 text-xs`}
            >
              {term.text}
              <button
                type="button"
                className="ml-2 text-slate-300 hover:text-white"
                aria-label={t("Remove {0}", term.text)}
                onClick={() => {
                  p.onRemoveManual(term);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5">
        <label htmlFor="terms" className="text-xs tracking-wide text-slate-500 uppercase">
          {t("Always mask these terms (one per line)")}
        </label>
        <textarea
          id="terms"
          className="field mt-2 min-h-20 w-full p-3 font-mono text-sm"
          spellCheck={false}
          value={draft}
          placeholder={t("Project Falcon\nAcme Retail")}
          onChange={(e) => {
            setDraft(e.target.value);
          }}
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <TypeSelect
            id="list-type"
            label={t("Type for listed terms")}
            value={listType}
            onChange={setListType}
          />
          <button
            type="button"
            className="btn-ghost !px-4 !py-2"
            onClick={() => {
              p.onSetUserTerms(parseTerms(draft, listType));
            }}
          >
            {t("Apply list (")}
            {parseTerms(draft, listType).length})
          </button>
          <span className="text-xs text-slate-500">
            {t("Kept in memory only. Reloading clears it.")}
          </span>
        </div>
      </div>

      <div className="mt-5">
        <label htmlFor="allowlist" className="text-xs tracking-wide text-slate-500 uppercase">
          {t("Never flag these values (one per line, or /regex/)")}
        </label>
        <textarea
          id="allowlist"
          className="field mt-2 min-h-16 w-full p-3 font-mono text-sm"
          spellCheck={false}
          value={allowDraft}
          placeholder={"+34 900 000 000\n/support@.*/"}
          onChange={(e) => {
            setAllowDraft(e.target.value);
          }}
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn-ghost !px-4 !py-2"
            onClick={() => {
              p.onSetAllowlist(parseAllowlist(allowDraft));
            }}
          >
            {t("Apply allowlist (")}
            {parseAllowlist(allowDraft).entries.length})
          </button>
          <span className="text-xs text-slate-500">
            {t(
              "Silences automatic findings only. Marked and listed terms still win. The audit report counts what was silenced.",
            )}
          </span>
        </div>
        {p.allowErrors.length > 0 && (
          <ul className="mt-2 text-xs text-amber-200" role="alert">
            {p.allowErrors.map((e) => (
              <li key={e}>{t(e)}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
