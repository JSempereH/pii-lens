import { EXTENDED_MODEL, WEB_EXTENDED_MODEL } from "../core/ner/extended";
import { downloadMb } from "../core/ner/model-cache";
import type { NerControls } from "../hooks/useNer";
import { useT } from "../i18n";
import { ModelLoadState } from "./ModelLoadState";

/** "40 s", "3 min": enough to decide whether to wait. */
function duration(seconds: number): string {
  return seconds < 90 ? `${String(seconds)} s` : `${String(Math.round(seconds / 60))} min`;
}

/**
 * The desktop app's larger model, in the browser. It is slow there, so it is never turned on by itself,
 * not even when its files are stored, and it says how much is left.
 */
export function LargeModelPanel({ ner }: { readonly ner: NerControls }) {
  const t = useT();
  const { status, stored } = ner;
  const on = status.state === "ready";
  const piece = on ? status.piece : undefined;
  const size = downloadMb(WEB_EXTENDED_MODEL);

  return (
    <section className="glass p-5" aria-label={t("Larger model")} data-testid="large-model-panel">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h3 className="text-sm font-semibold text-white">
            {t("Larger model")}{" "}
            <span className="ml-1 rounded-full border border-azure-400/30 px-2 py-0.5 text-[11px] font-medium text-azure-300">
              {on ? t("On") : t("Slow, for short documents")}
            </span>
          </h3>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            {t(
              "Finds more names, organizations and addresses, and also marks more things that are not personal data. A page of text can take 20 seconds or more, and it needs about 2 GB of free memory, so it is not for phones.",
            )}{" "}
            {stored === "stored" || on
              ? t("Its files are already stored in this browser, so nothing is downloaded.")
              : t(
                  "Turning it on downloads about {0} MB once from huggingface.co. Your text is never sent anywhere.",
                  size,
                )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(status.state === "off" || status.state === "error") && (
            <button type="button" className="btn-ghost !px-4 !py-2" onClick={ner.enable}>
              {status.state === "error"
                ? t("Try again")
                : stored === "stored"
                  ? t("Turn on the larger model")
                  : t("Download the larger model ({0} MB)", size)}
            </button>
          )}
          {(on || status.state === "loading") && (
            <button type="button" className="btn-ghost !px-4 !py-2" onClick={ner.disable}>
              {on ? t("Turn off the larger model") : t("Cancel")}
            </button>
          )}
          {(stored === "stored" || on) && status.state !== "loading" && (
            <button type="button" className="btn-ghost !px-4 !py-2" onClick={ner.deleteModel}>
              {t("Delete the larger model")}
            </button>
          )}
        </div>
      </div>

      <ModelLoadState status={status} />

      {piece && (
        <div className="mt-4" role="status" data-testid="large-model-progress">
          <p className="mb-1 text-xs text-slate-400">
            {t(
              "Reading the text: part {0} of {1}.",
              Math.min(piece.done + 1, piece.total),
              piece.total,
            )}{" "}
            {piece.secondsLeft !== undefined &&
              piece.secondsLeft > 0 &&
              t("About {0} left.", duration(piece.secondsLeft))}
          </p>
          <progress
            className="meter w-full"
            max={piece.total}
            value={piece.done}
            aria-label={t("Analysis progress")}
          />
        </div>
      )}

      <details className="mt-3 text-xs leading-5 text-slate-500">
        <summary className="cursor-pointer py-1.5">{t("About the model")}</summary>
        <p className="mt-1">
          {t(
            "{0} (license {1}), in the 8-bit version published as {2}, revision {3}. Files are checked against pinned SHA-256 hashes before use. The desktop app runs the same model several times faster.",
            EXTENDED_MODEL.name,
            WEB_EXTENDED_MODEL.license,
            WEB_EXTENDED_MODEL.repo,
            WEB_EXTENDED_MODEL.revision.slice(0, 7),
          )}
        </p>
      </details>
    </section>
  );
}
