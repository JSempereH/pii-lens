import { useT } from "../i18n";
import { where } from "../core/desktop";
import { NER_MODEL } from "../core/ner/model";
import { MODEL_DOWNLOAD_MB } from "../core/ner/model-cache";
import {
  CALIBRATION_CAVEAT,
  PROFILES,
  SENSITIVITY_LABEL,
  type Sensitivity,
} from "../core/ner/profiles";
import type { NerControls } from "../hooks/useNer";
import { ModelLoadState } from "./ModelLoadState";

/**
 * Opt-in control for the language model. Nothing is downloaded until the user
 * clicks. The copy states exactly what is fetched, from where, and that the
 * text itself never leaves the device.
 */
export function ModelPanel({
  ner,
  sensitivity,
  onSensitivity,
}: {
  readonly ner: NerControls;
  readonly sensitivity?: Sensitivity;
  readonly onSensitivity?: (s: Sensitivity) => void;
}) {
  const t = useT();
  const { status, stored } = ner;
  const busy = status.state === "loading";
  const on = status.state === "ready";

  return (
    <section className="glass p-5" aria-label={t("Language model")} data-testid="model-panel">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h3 className="text-sm font-semibold text-white">
            {t("Names, organizations and places")}{" "}
            <span className="ml-1 rounded-full border border-azure-400/30 px-2 py-0.5 text-[11px] font-medium text-azure-300">
              {on ? t("On") : t("Optional")}
            </span>
          </h3>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            {t("A small AI model that runs in ")}
            {t(where().place)}.{" "}
            {stored === "stored" || on ? (
              <>
                {t("The model file is already stored in ")}
                {t(where().store)}
                {t(", so nothing is downloaded.")}
              </>
            ) : (
              <>
                {t("Turning it on downloads about ")}
                {MODEL_DOWNLOAD_MB}
                {t(" MB once from huggingface.co and keeps it in ")}
                {t(where().store)}
                {t(". Only those public files are fetched. Your text is never sent anywhere.")}
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {status.state === "off" && (
            <button type="button" className="btn-primary !px-4 !py-2" onClick={ner.enable}>
              {stored === "stored"
                ? t("Turn on")
                : t("Download and turn on ({0} MB)", MODEL_DOWNLOAD_MB)}
            </button>
          )}
          {on && sensitivity && onSensitivity && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <label
                htmlFor="sensitivity"
                className="text-xs tracking-wide text-slate-500 uppercase"
              >
                {t("Sensitivity")}
              </label>
              <select
                id="sensitivity"
                className="field"
                value={sensitivity}
                onChange={(e) => {
                  onSensitivity(e.target.value as Sensitivity);
                }}
              >
                {(Object.keys(SENSITIVITY_LABEL) as Sensitivity[]).map((k) => (
                  <option key={k} value={k}>
                    {t(SENSITIVITY_LABEL[k])}
                  </option>
                ))}
              </select>
              <details className="max-w-xl text-xs leading-5 text-slate-500">
                <summary className="cursor-pointer py-1.5">{t("What does this change?")}</summary>
                <span className="mt-1 block" data-testid="sensitivity-help">
                  {t(PROFILES[sensitivity].description)}. {t(CALIBRATION_CAVEAT)}
                  {t(" Higher recall means more false positives to review.")}
                  {sensitivity !== "balanced" &&
                    t(
                      " It also reads lowercase words in Title Case, which finds names typed without capitals, at the cost of more false positives.",
                    )}
                </span>
              </details>
            </div>
          )}

          {status.state === "error" && (
            <button type="button" className="btn-primary !px-4 !py-2" onClick={ner.enable}>
              {t("Try again")}
            </button>
          )}
          {on && (
            <button type="button" className="btn-ghost !px-4 !py-2" onClick={ner.disable}>
              {t("Turn off")}
            </button>
          )}
          {(stored === "stored" || on) && !busy && (
            <button type="button" className="btn-ghost !px-4 !py-2" onClick={ner.deleteModel}>
              {t("Delete stored model")}
            </button>
          )}
        </div>
      </div>

      <ModelLoadState status={status} />

      <details className="mt-3 text-xs leading-5 text-slate-500">
        <summary className="cursor-pointer py-1.5">{t("About the model")}</summary>
        <p className="mt-1">
          {t("Languages: ")}
          {NER_MODEL.languages.join(", ")}
          {t(". Model: ")}
          {NER_MODEL.baseModel}
          {t(" (license")} {NER_MODEL.license}
          {t("), int8, revision ")}
          {NER_MODEL.revision.slice(0, 7)}
          {t(
            ". It is probabilistic: it misses names and mislabels others, and works best on properly capitalized text. Files are checked against pinned SHA-256 hashes before use.",
          )}
        </p>
      </details>
    </section>
  );
}
