import { useT } from "../i18n";
import { EXTENDED_MODEL } from "../core/ner/extended";
import type { ExtendedControls } from "../hooks/useExtended";

/**
 * The desktop app's extended detection: a larger model run natively on this computer. Shown only
 * in the desktop app. It is on by default (finding more is why the desktop app exists) and can be
 * switched off; the choice is remembered.
 */
export function ExtendedPanel({ extended }: { readonly extended: ExtendedControls }) {
  const t = useT();
  const { status, enabled, setEnabled } = extended;
  const ready = status.state === "ready";

  return (
    <section
      className="glass p-5"
      aria-label={t("Extended detection")}
      data-testid="extended-panel"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h3 className="text-sm font-semibold text-white">
            {t("Extended detection")}{" "}
            <span className="ml-1 rounded-full border border-azure-400/30 px-2 py-0.5 text-[11px] font-medium text-azure-300">
              {ready
                ? enabled
                  ? t("On")
                  : t("Off")
                : status.state === "loading"
                  ? t("Loading")
                  : t("Not available")}
            </span>
          </h3>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            {t(
              "A larger model that runs on this computer, outside the window. It finds more addresses, identity numbers and names, and also marks more things that are not personal data, so expect more findings to reject in review.",
            )}
          </p>
        </div>

        {ready && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
              }}
              data-testid="extended-switch"
            />
            {t("Use extended detection")}
          </label>
        )}
      </div>

      {status.state === "loading" && (
        <p className="mt-3 text-sm text-slate-400" role="status" aria-live="polite">
          {t("Checking the model files and loading the model…")}
        </p>
      )}
      {status.state === "missing" && (
        <p className="mt-3 text-sm text-amber-200" role="status" data-testid="extended-missing">
          {t("The model files are not installed. Run ")}
          <code>make desktop-model</code>
          {t(" in the PII Lens folder; it puts them in ")}
          <code>{status.dir}</code>
          {t(". Detection works without them, as in the browser.")}
        </p>
      )}
      {status.state === "failed" && (
        <p role="alert" className="mt-3 text-sm text-red-300" data-testid="extended-error">
          {t("The model could not be loaded, so it is not used.")}{" "}
          <span className="text-red-300/80">{status.message}</span>
        </p>
      )}

      <details className="mt-3 text-xs leading-5 text-slate-500">
        <summary className="cursor-pointer py-1.5">{t("About the model")}</summary>
        <p className="mt-1">
          {EXTENDED_MODEL.name}
          {t(" (license ")}
          {EXTENDED_MODEL.license}
          {t("), revision")} {EXTENDED_MODEL.revision.slice(0, 7)}, {EXTENDED_MODEL.format} (
          {EXTENDED_MODEL.sizeMb}{" "}
          {t(
            "MB). The files are checked against pinned SHA-256 hashes before use and are never downloaded by the app. On independent test sets it raised the share of personal data found from 86 to 92 % to 96 to 99.6 %, at 11 to 21 points less precision (see eval/comparison/README.md).",
          )}
        </p>
      </details>
    </section>
  );
}
