import type { NerStatus } from "../core/ner/client";
import { useT } from "../i18n";

function mb(bytes: number): string {
  return (bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0);
}

/** Download progress of a model, or why it could not be loaded. */
export function ModelLoadState({ status }: { readonly status: NerStatus }) {
  const t = useT();
  if (status.state === "loading")
    return (
      <div className="mt-4" role="status" aria-live="polite">
        <div className="mb-1 flex justify-between text-xs text-slate-400">
          <span>{status.total === 0 ? t("Starting…") : t("Downloading and verifying…")}</span>
          {status.total > 0 && (
            <span>
              {mb(status.loaded)} / {mb(status.total)}
              {t(" MB")}
            </span>
          )}
        </div>
        <progress
          className="meter w-full"
          max={status.total > 0 ? status.total : undefined}
          value={status.total > 0 ? status.loaded : undefined}
          aria-label={t("Model download progress")}
        />
      </div>
    );
  if (status.state === "error")
    return (
      <p role="alert" className="mt-3 text-sm text-red-300" data-testid="model-error">
        {status.integrity
          ? t(
              "The downloaded files did not match their expected checksums, so they were discarded and not used. ",
            )
          : t("The model could not be loaded. ")}
        <span className="text-red-300/80">{status.message}</span>
      </p>
    );
  return null;
}
