import { useMemo, useRef, useState } from "react";
import { buildAuditReport, type AuditInput } from "../core/audit";
import { buildZip, redactOpened, safeFilename, sha256, type BatchOutput } from "../core/batch";
import { buildCertificate, type CertificateFile } from "../core/certificate";
import { applyMask, type MaskConfig } from "../core/mask/operators";
import type { EntityType } from "../core/types";
import { useBatch, viewOf, type BatchView, type BatchWork } from "../hooks/useBatch";
import { locale, useLang, useT } from "../i18n";
import { BitsLoader } from "./BitsLoader";
import { CandidateReview } from "./CandidateReview";
import { saveFile } from "./download";

interface Props {
  readonly work: BatchWork;
  /** A model is still loading: analysing now would find less. */
  readonly paused: boolean;
  readonly config: MaskConfig;
  readonly leave: ReadonlySet<EntityType>;
  readonly profile: string;
  readonly seed: string;
  readonly audit: Pick<
    AuditInput,
    "versions" | "userTerms" | "manualTerms" | "substituteSeedUsed" | "sensitivity"
  >;
}

interface Outcome {
  readonly exported: number;
  /** Documents whose check failed. They are not in the ZIP. */
  readonly refused: readonly { readonly name: string; readonly message: string }[];
}

/**
 * Several documents in one go, for the desktop app. Each one is reviewed as usual; the ZIP can only be
 * made when every document was reviewed or somebody accepted it as it is.
 */
export function BatchPanel({ work, paused, config, leave, profile, seed, audit }: Props) {
  const t = useT();
  const lang = useLang();
  const batch = useBatch(work, paused);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ for: unknown; result: Outcome } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const n = (x: number): string => x.toLocaleString(locale(lang));

  const views = useMemo(
    () => batch.items.map((i) => viewOf(i, leave, work)),
    [batch.items, leave, work],
  );
  const usable = views.filter((v) => v.item.error === undefined);
  const waiting = usable.filter((v) => v.item.work !== work).length;
  const notReady = usable.filter((v) => !v.ready);
  const sum = (f: (v: BatchView) => number): number => usable.reduce((a, v) => a + f(v), 0);
  const failed = views.length - usable.length;
  const canExport = usable.length > 0 && notReady.length === 0 && busy === null;
  const reviewing = views.find((v) => v.item.id === open && v.item.work !== undefined);

  const exportAll = async (): Promise<void> => {
    setFailure(null);
    const files: BatchOutput[] = [];
    const records: CertificateFile[] = [];
    const refused: { name: string; message: string }[] = [];
    const taken = new Set<string>();
    try {
      for (const [i, v] of usable.entries()) {
        const { opened, sourceSha256 } = v.item;
        if (!opened || sourceSha256 === undefined) continue;
        setBusy(t("Redacting {0} of {1}…", i + 1, usable.length));
        const { segments } = applyMask(v.text, v.spans, config, { seed });
        const result = await redactOpened(opened, segments, false);
        if (!result.verification.ok) {
          refused.push({ name: v.item.file.name, message: result.verification.message });
          continue;
        }
        const hidden = segments.flatMap((s) => (s.kind === "masked" ? [s.original] : []));
        const name = safeFilename(result.filename, hidden, i + 1, taken);
        const report = buildAuditReport({
          ...audit,
          text: v.text,
          spans: v.spans,
          config,
          segments,
        });
        files.push(
          { name: `documents/${name}`, bytes: result.bytes },
          {
            name: `audit/${name}.json`,
            bytes: new TextEncoder().encode(JSON.stringify(report, null, 2)),
          },
        );
        records.push({
          name,
          kind: opened.kind === "text" ? "text" : opened.document.kind,
          sourceSha256,
          outputSha256: await sha256(result.bytes),
          candidates: v.candidates,
          ignored: v.item.ignored,
          leave,
          verification: result.verification,
          notices: [
            ...(opened.kind === "document" ? opened.document.notices : []),
            ...result.notices,
          ],
        });
      }
      if (records.length > 0) {
        const page = buildCertificate(
          { files: records, config, profile, versions: audit.versions },
          lang,
          t,
        );
        files.push({ name: "certificate.html", bytes: new TextEncoder().encode(page) });
        saveFile("pii-lens-documents.zip", buildZip(files), "application/zip");
      }
      setOutcome({ for: views, result: { exported: records.length, refused } });
    } catch (e: unknown) {
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const state = (v: BatchView): string => {
    if (v.item.error !== undefined) return t("Could not be read: {0}", t(v.item.error));
    if (v.item.id === batch.current) return batch.note === null ? t("Analyzing…") : t(batch.note);
    if (v.item.work !== work) return t("Waiting");
    const found = t("{0} candidates, {1} to review", n(v.candidates.length), n(v.pending));
    return `${found}. ${v.ready ? t("Ready") : t("Needs review")}`;
  };

  return (
    <details className="glass group p-5" data-testid="batch-panel">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-white">
        <span>
          {t("Several documents at once")}
          <span className="ml-2 font-normal text-slate-400">
            {t("files or a ZIP in, a ZIP with a certificate out")}
          </span>
        </span>
        <span aria-hidden className="text-slate-400 transition group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="mt-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={picker}
            type="file"
            multiple
            className="sr-only"
            tabIndex={-1}
            accept=".zip,.txt,.md,.docx,.pdf,.png,.jpg,.jpeg,.webp,.bmp"
            aria-label={t("Add files to the batch")}
            onChange={(e) => {
              const chosen = [...(e.target.files ?? [])];
              e.target.value = "";
              void batch.add(chosen);
            }}
          />
          <button
            type="button"
            className="btn-ghost !px-4 !py-2"
            disabled={busy !== null}
            onClick={() => picker.current?.click()}
          >
            {t("Add files or a ZIP")}
          </button>
          {views.length > 0 && (
            <button
              type="button"
              className="btn-ghost !px-4 !py-2"
              disabled={busy !== null}
              onClick={() => {
                batch.clear();
                setOpen(null);
              }}
            >
              {t("Empty the list")}
            </button>
          )}
          {paused && views.length > 0 && (
            <span className="text-xs text-slate-400">
              {t("Waiting for the model to load, so that nothing is analysed without it.")}
            </span>
          )}
        </div>
        {batch.error !== null && (
          <p role="alert" className="text-sm text-red-300">
            {t(batch.error)}
          </p>
        )}
        {batch.skipped.length > 0 && (
          <p className="text-xs leading-5 text-amber-200" data-testid="batch-skipped">
            {t("Left out, because the app cannot read them: {0}", batch.skipped.join(", "))}
          </p>
        )}

        {views.length > 0 && (
          <>
            <p className="text-sm text-slate-300" data-testid="batch-totals" aria-live="polite">
              {t(
                "{0} documents, {1} candidates ({2} mentions), {3} to review, {4} left visible",
                n(usable.length),
                n(sum((v) => v.candidates.length)),
                n(sum((v) => v.spans.length)),
                n(sum((v) => v.pending)),
                n(sum((v) => v.candidates.filter((c) => c.status === "visible").length)),
              )}{" "}
              {waiting > 0 && !paused && <BitsLoader />}
            </p>
            <ul className="divide-y divide-white/5" aria-label={t("Documents of the batch")}>
              {views.map((v) => (
                <li
                  key={v.item.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5"
                  data-testid="batch-item"
                  data-ready={v.ready}
                >
                  <span className="min-w-[14rem] flex-1">
                    <span className="block truncate font-mono text-sm text-white">
                      {v.item.file.name}
                    </span>
                    <span
                      className={`block text-xs leading-5 ${v.item.error === undefined ? "text-slate-400" : "text-red-300"}`}
                    >
                      {state(v)}
                    </span>
                  </span>
                  {v.item.error === undefined && v.item.work === work && (
                    <>
                      <label className="flex items-center gap-2 text-xs text-slate-300">
                        <input
                          type="checkbox"
                          checked={v.item.accepted}
                          onChange={(e) => {
                            batch.accept([v.item.id], e.target.checked);
                          }}
                        />
                        {v.candidates.length === 0
                          ? t("I looked at it: it has nothing to hide")
                          : t("Accept without reviewing the rest")}
                      </label>
                      <button
                        type="button"
                        className="btn-ghost !px-3 !py-1.5 !text-xs"
                        aria-expanded={open === v.item.id}
                        aria-label={t("Review {0}", v.item.file.name)}
                        onClick={() => {
                          setOpen(open === v.item.id ? null : v.item.id);
                        }}
                      >
                        {open === v.item.id ? t("Close") : t("Review")}
                      </button>
                    </>
                  )}
                  {v.item.error !== undefined && (
                    <button
                      type="button"
                      className="btn-ghost !px-3 !py-1.5 !text-xs"
                      onClick={() => {
                        batch.retry(v.item.id);
                      }}
                    >
                      {t("Try again")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost !px-3 !py-1.5 !text-xs"
                    disabled={busy !== null}
                    aria-label={t("Take {0} off the list", v.item.file.name)}
                    onClick={() => {
                      batch.remove(v.item.id);
                    }}
                  >
                    {t("Take off")}
                  </button>
                </li>
              ))}
            </ul>

            {reviewing && (
              <div className="space-y-3" data-testid="batch-review">
                <h4 className="font-mono text-sm text-white">{reviewing.item.file.name}</h4>
                {reviewing.item.opened?.kind === "document" && (
                  <ul className="space-y-1 text-xs leading-5 text-slate-400">
                    {reviewing.item.opened.document.notices.map((x) => (
                      <li key={x}>{t(x)}</li>
                    ))}
                  </ul>
                )}
                <CandidateReview
                  key={reviewing.item.id}
                  text={reviewing.text}
                  candidates={reviewing.candidates}
                  working={reviewing.item.work !== work}
                  onDecide={(chosen, decision) => {
                    batch.decide(reviewing.item.id, chosen, decision);
                  }}
                  onUndo={
                    reviewing.item.undo.length > 0
                      ? () => {
                          batch.undo(reviewing.item.id);
                        }
                      : undefined
                  }
                />
                <p className="text-xs leading-5 text-slate-400">
                  {t(
                    "To add something that was missed, put it in your list of terms (Options and review), which applies to every document, or open the document on its own to draw boxes.",
                  )}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-4">
              <button
                type="button"
                className="btn-primary !px-4 !py-2"
                disabled={!canExport}
                onClick={() => void exportAll()}
              >
                {busy ?? t("Redact {0} documents into a ZIP", n(usable.length))}
              </button>
              {waiting === 0 && notReady.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost !px-4 !py-2"
                  onClick={() => {
                    batch.accept(
                      notReady.map((v) => v.item.id),
                      true,
                    );
                  }}
                >
                  {t(
                    "Accept the {0} left: {1} unreviewed values will be masked",
                    n(notReady.length),
                    n(notReady.reduce((a, v) => a + v.pending, 0)),
                  )}
                </button>
              )}
              {failed > 0 && (
                <span className="text-xs text-amber-200">
                  {t("{0} could not be read and will not be in the ZIP.", n(failed))}
                </span>
              )}
            </div>
          </>
        )}
        {failure !== null && (
          <p role="alert" className="text-sm text-red-300">
            {t(failure)}
          </p>
        )}
        {outcome?.for === views && (
          <div role="status" className="space-y-1 text-sm" data-testid="batch-outcome">
            <p className="text-emerald-300">
              {t("{0} documents redacted and checked.", n(outcome.result.exported))}
            </p>
            {outcome.result.refused.map((r) => (
              <p key={r.name} className="text-red-300">
                {t("Not in the ZIP: {0}. {1}", r.name, t(r.message))}
              </p>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
