import { useT } from "../i18n";
import { useEffect, useMemo } from "react";
import type { LoadedDocument, RedactionResult } from "../core/documents";

/** Thumbnails of the redacted pages, from in-memory images (blob: URLs, never uploaded). */
function Previews({
  images,
  pages,
}: {
  readonly images: readonly Uint8Array<ArrayBuffer>[];
  readonly pages?: readonly number[] | undefined;
}) {
  const t = useT();
  const urls = useMemo(
    () => images.map((b) => URL.createObjectURL(new Blob([b], { type: "image/jpeg" }))),
    [images],
  );
  useEffect(
    () => () => {
      urls.forEach((u) => {
        URL.revokeObjectURL(u);
      });
    },
    [urls],
  );
  return (
    <div className="space-y-2">
      <p className="text-xs leading-5 text-amber-200/90">
        {t(
          "Check every page by eye before sharing: look for any part of a value that is still visible.",
        )}
      </p>
      <div className="flex gap-3 overflow-x-auto pb-2" data-testid="previews">
        {urls.map((u, i) => (
          <img
            key={u}
            src={u}
            alt={`Redacted page ${String(pages?.[i] ?? i + 1)}`}
            className="h-[34rem] w-auto max-w-none rounded-lg border border-white/10 bg-white"
          />
        ))}
      </div>
    </div>
  );
}

interface Props {
  readonly document: LoadedDocument;
  readonly busy: boolean;
  /** The analysis has not finished: what it has yet to find would stay readable in the file. */
  readonly waiting?: boolean;
  readonly result: RedactionResult | null;
  readonly error: string | null;
  readonly onExport: () => void;
  readonly keepPages: boolean;
  readonly onKeepPages: (keep: boolean) => void;
  readonly onClose: () => void;
  readonly onDownload: () => void;
  /** Saves the certificate of this export. */
  readonly onCertificate: () => void;
}

/** Shows the loaded file, what could not be handled, and the verified export. */
export function DocumentPanel({
  document: doc,
  busy,
  waiting = false,
  result,
  error,
  onExport,
  keepPages,
  onKeepPages,
  onClose,
  onDownload,
  onCertificate,
}: Props) {
  const t = useT();
  const label =
    doc.kind === "docx" ? t("Word document") : doc.kind === "image" ? t("Image") : "PDF";
  const output = doc.kind === "image" ? ".png image" : `.${doc.kind}`;
  return (
    <section className="glass p-5" aria-label={t("Document")} data-testid="document-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-white">
            {label}: <span className="font-mono">{doc.name}</span>
          </h3>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            {t(
              "The text is read-only so every masked value maps exactly onto the file. Review the findings below, then export.",
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-primary !px-4 !py-2"
            disabled={busy || waiting}
            onClick={onExport}
          >
            {busy
              ? t("Working…")
              : waiting
                ? t("Waiting for the analysis…")
                : t("Redact as {0}", output)}
          </button>
          <button type="button" className="btn-ghost !px-4 !py-2" onClick={onClose}>
            {t("Close")}
          </button>
        </div>
      </div>

      {doc.kind === "pdf" && (
        <label className="mt-4 flex items-start gap-2 text-sm leading-6 text-slate-300">
          <input
            type="checkbox"
            className="mt-1.5"
            checked={keepPages}
            onChange={(e) => {
              onKeepPages(e.target.checked);
            }}
          />
          <span>
            {t("Keep pages without findings unchanged")}
            <span className="block text-xs leading-5 text-slate-500">
              {t(
                "Smaller file and the original look, but those pages keep their selectable text, so anything the detectors missed on them can still be copied. Off by default: every page is rebuilt as an image.",
              )}
            </span>
          </span>
        </label>
      )}

      <ul className="mt-4 space-y-1.5 text-sm leading-6 text-slate-400" aria-label={t("Notices")}>
        {doc.notices.map((n) => (
          <li key={n} className="flex gap-2">
            <span aria-hidden className="text-azure-400">
              •
            </span>
            <span>{t(n)}</span>
          </li>
        ))}
      </ul>

      {error !== null && (
        <p role="alert" className="mt-4 text-sm text-red-300" data-testid="document-error">
          {t(error)}
        </p>
      )}

      {result && (
        <div
          className="mt-4 space-y-2 rounded-xl border border-white/10 p-4"
          data-testid="redaction-result"
        >
          <p
            role="status"
            data-ok={result.verification.ok}
            className={`text-sm font-medium ${result.verification.ok ? "text-emerald-300" : "text-red-300"}`}
          >
            {t(result.verification.message)}
          </p>
          <ul className="space-y-1 text-xs leading-5 text-slate-500">
            {result.notices.map((n) => (
              <li key={n}>{t(n)}</li>
            ))}
          </ul>
          {result.previews && result.previews.length > 0 && (
            <Previews images={result.previews} pages={result.previewPages} />
          )}
          {result.verification.ok ? (
            <div className="flex flex-wrap gap-2">
              {" "}
              <button type="button" className="btn-primary !px-4 !py-2" onClick={onDownload}>
                {t("Download ")}
                {result.filename}
              </button>
              <button type="button" className="btn-ghost !px-4 !py-2" onClick={onCertificate}>
                {t("Certificate (HTML)")}
              </button>
            </div>
          ) : (
            <p className="text-xs text-red-300">
              {t("Download is disabled because the check failed.")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
