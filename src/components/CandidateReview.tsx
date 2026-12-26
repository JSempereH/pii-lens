import { locale, useT, type Translate } from "../i18n";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  measureCandidates,
  type Candidate,
  type CandidateMetrics,
  type CandidateStatus,
} from "../core/candidates";
import type { EntityType } from "../core/types";
import { BitsLoader } from "./BitsLoader";
import { CONFIDENCE_LABEL, confidenceOf, ENTITY_META } from "./entity";

export type Decision = "mask" | "leave";

interface Props {
  readonly text: string;
  readonly candidates: readonly Candidate[];
  /** True while a detector is still running, so the figures can still grow. */
  readonly working: boolean;
  readonly onDecide: (candidates: readonly Candidate[], decision: Decision) => void;
  /** Takes back the last decision. Absent when there is none. */
  readonly onUndo?: (() => void) | undefined;
  /** Shows one mention on the page. Only for documents with a page view. */
  readonly onShow?: ((candidate: Candidate, mention: number) => void) | undefined;
}

type StatusFilter = CandidateStatus | "all";
type Order = "doubtful" | "document" | "mentions";

const ROWS = 100;
const CONTEXT = 40;

const STATUS_LABEL: Readonly<Record<CandidateStatus, string>> = {
  pending: "To review",
  masked: "Masked",
  visible: "Left visible",
};

function Figure({
  label,
  value,
  hint,
  testId,
}: {
  readonly label: string;
  readonly value: number;
  readonly hint: string;
  readonly testId: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
      <dt className="text-xs text-slate-400">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold text-white tabular-nums" data-testid={testId}>
        {value.toLocaleString(locale())}
      </dd>
      <dd className="mt-0.5 text-xs leading-5 text-slate-400">{hint}</dd>
    </div>
  );
}

function Figures({ metrics }: { readonly metrics: CandidateMetrics }) {
  const t = useT();
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="candidate-metrics">
      <Figure
        label={t("Candidates")}
        value={metrics.terms}
        hint={t(
          "{0} {1} in the document",
          metrics.mentions.toLocaleString(locale()),
          metrics.mentions === 1 ? t("mention") : t("mentions"),
        )}
        testId="metric-terms"
      />
      <Figure
        label={t("To review")}
        value={metrics.pending}
        hint={t("masked unless you say otherwise")}
        testId="metric-pending"
      />
      <Figure
        label={t("Confirmed")}
        value={metrics.masked}
        hint={t("you decided to mask them")}
        testId="metric-masked"
      />
      <Figure
        label={t("Left visible")}
        value={metrics.visible}
        hint={t("readable in the output")}
        testId="metric-visible"
      />
    </dl>
  );
}

/** The words around the first mention, which usually settle whether it is personal data. */
function Context({ text, candidate }: { readonly text: string; readonly candidate: Candidate }) {
  const [first] = candidate.mentions;
  if (!first) return null;
  const flat = (s: string): string => s.replace(/\s+/g, " ");
  const from = Math.max(0, first.start - CONTEXT);
  const to = Math.min(text.length, first.end + CONTEXT);
  return (
    <span className="block truncate text-xs leading-5 text-slate-400">
      {from > 0 && "…"}
      {flat(text.slice(from, first.start))}
      <strong className="font-medium text-slate-200">
        {flat(text.slice(first.start, first.end))}
      </strong>
      {flat(text.slice(first.end, to))}
      {to < text.length && "…"}
    </span>
  );
}

function where(c: Candidate, t: Translate): string {
  const mentions = `${String(c.mentions.length)} ${c.mentions.length === 1 ? t("mention") : t("mentions")}`;
  if (c.pages.length === 0) return mentions;
  const shown = c.pages.slice(0, 6).join(", ");
  return `${mentions}, ${c.pages.length === 1 ? t("page") : t("pages")} ${shown}${c.pages.length > 6 ? "…" : ""}`;
}

/**
 * The desktop app's review desk: how many values are candidates for personal data, and a quick way
 * to go through them. One decision covers every mention of a value. Nothing has to be decided:
 * what is not reviewed is masked.
 */
export function CandidateReview({ text, candidates, working, onDecide, onUndo, onShow }: Props) {
  const t = useT();
  const [status, setStatus] = useState<StatusFilter>("pending");
  const [type, setType] = useState<EntityType | null>(null);
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<Order>("doubtful");
  const [limit, setLimit] = useState(ROWS);
  const [active, setActive] = useState(0);
  // Which mention "Show" displays next, by candidate.
  const [shownMention, setShownMention] = useState<ReadonlyMap<string, number>>(new Map());
  const list = useRef<HTMLUListElement>(null);
  const refocus = useRef(false);

  const metrics = useMemo(() => measureCandidates(candidates), [candidates]);
  // A type can disappear with an edit or a new file: its filter goes with it.
  const activeType = metrics.byType.some(([t]) => t === type) ? type : null;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const kept = candidates.filter(
      (c) =>
        (status === "all" || c.status === status) &&
        (activeType === null || c.type === activeType) &&
        (q === "" || c.value.toLowerCase().includes(q)),
    );
    if (order === "doubtful") kept.sort((a, b) => a.score - b.score);
    else if (order === "mentions") kept.sort((a, b) => b.mentions.length - a.mentions.length);
    return kept;
  }, [candidates, status, activeType, query, order]);
  const rows = filtered.slice(0, limit);
  const current = Math.min(active, Math.max(0, rows.length - 1));

  // After a decision with the keyboard the row may be gone: go on with the one in its place.
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    list.current?.querySelector<HTMLElement>(`[data-row="${String(current)}"]`)?.focus();
  }, [rows, current]);

  const show = (c: Candidate): void => {
    const mention = (shownMention.get(c.key) ?? 0) % c.mentions.length;
    setShownMention(new Map(shownMention).set(c.key, mention + 1));
    onShow?.(c, mention);
  };

  const onKeyDown = (e: KeyboardEvent, c: Candidate, index: number): void => {
    // Buttons inside the row keep their own keys, and browser shortcuts stay untouched.
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    const step = key === "arrowdown" ? 1 : key === "arrowup" ? -1 : 0;
    if (step !== 0) {
      const next = Math.min(rows.length - 1, Math.max(0, index + step));
      setActive(next);
      list.current?.querySelector<HTMLElement>(`[data-row="${String(next)}"]`)?.focus();
    } else if (key === "m" || key === "l") {
      refocus.current = true;
      setActive(index);
      onDecide([c], key === "m" ? "mask" : "leave");
    } else if (key === "u" && onUndo) {
      refocus.current = true;
      onUndo();
    } else if (key === "enter" && onShow) show(c);
    else return;
    e.preventDefault();
  };

  const reset = (): void => {
    setActive(0);
    setLimit(ROWS);
  };
  const tabs: readonly (readonly [StatusFilter, string, number])[] = [
    ["pending", STATUS_LABEL.pending, metrics.pending],
    ["masked", "Confirmed", metrics.masked],
    ["visible", STATUS_LABEL.visible, metrics.visible],
    ["all", "All", metrics.terms],
  ];
  const chip = (on: boolean): string =>
    `rounded-full border px-3 py-1 text-xs transition ${
      on
        ? "border-azure-400/70 bg-azure-500/20 text-white"
        : "border-white/12 text-slate-300 hover:border-azure-400/50"
    }`;
  const reviewed = metrics.terms - metrics.pending;

  return (
    <section className="glass space-y-4 p-5" aria-label={t("Candidates")} data-testid="candidates">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            {t("Candidates for personal data ")}
            {working && <BitsLoader />}
          </h3>
          <p className="mt-1 text-xs leading-5 text-slate-400">
            {t("One decision covers every mention of a value. What you do not review is masked.")}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span data-testid="review-progress">
            {reviewed}
            {t(" of ")}
            {metrics.terms}
            {t(" reviewed")}
          </span>
          <progress
            className="meter"
            data-confidence="high"
            value={reviewed}
            max={Math.max(1, metrics.terms)}
            aria-label={t("Candidates reviewed")}
          />
          <button
            type="button"
            className="btn-ghost !px-3 !py-1.5 !text-xs disabled:opacity-40"
            disabled={!onUndo}
            onClick={onUndo}
          >
            {t("Undo")}
          </button>
        </div>
      </header>

      <Figures metrics={metrics} />

      {metrics.byType.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("Filter by type")}>
          {metrics.byType.map(([kind, n]) => (
            <button
              key={kind}
              type="button"
              className={chip(activeType === kind)}
              aria-pressed={activeType === kind}
              onClick={() => {
                setType(activeType === kind ? null : kind);
                reset();
              }}
            >
              {t(ENTITY_META[kind].label)} <span className="text-slate-400 tabular-nums">{n}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("Filter by decision")}>
          {tabs.map(([id, label, n]) => (
            <button
              key={id}
              type="button"
              className={chip(status === id)}
              aria-pressed={status === id}
              onClick={() => {
                setStatus(id);
                reset();
              }}
            >
              {t(label)} <span className="text-slate-400 tabular-nums">{n}</span>
            </button>
          ))}
        </div>
        <input
          type="search"
          className="field !py-1.5 md:ml-auto"
          placeholder={t("Search a value")}
          aria-label={t("Search candidates")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            reset();
          }}
        />
        <select
          className="field !py-1.5"
          aria-label={t("Order of the candidates")}
          value={order}
          onChange={(e) => {
            setOrder(e.target.value as Order);
            reset();
          }}
        >
          <option value="doubtful">{t("Least certain first")}</option>
          <option value="document">{t("Document order")}</option>
          <option value="mentions">{t("Most mentions first")}</option>
        </select>
      </div>

      {rows.length === 0 ? (
        <p className="py-4 text-sm text-slate-400" data-testid="candidates-empty">
          {metrics.terms === 0
            ? t("Nothing found so far. That does not mean there is no personal data.")
            : status === "pending" && metrics.pending === 0
              ? t("Everything has been reviewed.")
              : t("No candidate matches these filters.")}
        </p>
      ) : (
        <>
          <ul
            ref={list}
            className="max-h-[28rem] divide-y divide-white/5 overflow-auto"
            aria-label={t("Candidates")}
          >
            {rows.map((c, i) => {
              const confidence = confidenceOf(c.score);
              return (
                <li
                  key={c.key}
                  data-row={i}
                  data-testid="candidate"
                  data-status={c.status}
                  tabIndex={i === current ? 0 : -1}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-2 py-2.5 focus-visible:bg-white/[0.06]"
                  onFocus={() => {
                    setActive(i);
                  }}
                  onKeyDown={(e) => {
                    onKeyDown(e, c, i);
                  }}
                >
                  <span
                    className={`hl ${ENTITY_META[c.type].className} w-28 shrink-0 !px-2 text-center text-xs`}
                  >
                    {t(ENTITY_META[c.type].label)}
                  </span>
                  <span className="min-w-[14rem] flex-1 overflow-hidden">
                    <span className="block truncate font-mono text-sm text-white" title={c.value}>
                      {c.value}
                    </span>
                    <Context text={text} candidate={c} />
                    <span className="block text-xs leading-5 text-slate-400">
                      {where(c, t)}. {t(CONFIDENCE_LABEL[confidence])}
                      {t(" confidence,")} {Math.round(c.score * 100)}%.
                      {status === "all" && ` ${t(STATUS_LABEL[c.status])}.`}
                      {c.exposed > 0 && t(" {0} left visible on the page.", c.exposed)}
                    </span>
                  </span>
                  <span className="flex shrink-0 gap-2">
                    {onShow && (
                      <button
                        type="button"
                        className="btn-ghost !px-3 !py-1.5 !text-xs"
                        aria-label={t("Show {0} on the page", c.value)}
                        onClick={() => {
                          show(c);
                        }}
                      >
                        {t("Show")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-ghost !px-3 !py-1.5 !text-xs disabled:opacity-40"
                      disabled={c.status === "masked" && c.exposed === 0}
                      aria-label={t("Mask {0}", c.value)}
                      onClick={() => {
                        onDecide([c], "mask");
                      }}
                    >
                      {t("Mask")}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost !px-3 !py-1.5 !text-xs disabled:opacity-40"
                      disabled={c.status === "visible"}
                      aria-label={t("Leave {0} visible", c.value)}
                      onClick={() => {
                        onDecide([c], "leave");
                      }}
                    >
                      {t("Leave visible")}
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
          <footer className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            {filtered.length > rows.length && (
              <button
                type="button"
                className="btn-ghost !px-3 !py-1.5 !text-xs"
                onClick={() => {
                  setLimit((n) => n + ROWS);
                }}
              >
                {t("Show more (")}
                {filtered.length - rows.length}
                {t(" left)")}
              </button>
            )}
            <button
              type="button"
              className="btn-ghost !px-3 !py-1.5 !text-xs"
              onClick={() => {
                onDecide(filtered, "mask");
              }}
            >
              {t("Mask these ")}
              {filtered.length}
            </button>
            <button
              type="button"
              className="btn-ghost !px-3 !py-1.5 !text-xs"
              onClick={() => {
                onDecide(filtered, "leave");
              }}
            >
              {t("Leave these ")}
              {filtered.length}
              {t(" visible")}
            </button>
            <span className="ml-auto">
              {t("Keys in the list: ↑ ↓ move, M mask, L leave visible, U undo")}
              {onShow ? t(", Enter show") : ""}
            </span>
          </footer>
        </>
      )}
    </section>
  );
}
