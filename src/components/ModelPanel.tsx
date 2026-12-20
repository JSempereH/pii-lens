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

function mb(bytes: number): string {
  return (bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0);
}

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
  const { status, stored } = ner;
  const busy = status.state === "loading";
  const on = status.state === "ready";

  return (
    <section className="glass p-5" aria-label="Language model" data-testid="model-panel">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h3 className="text-sm font-semibold text-white">
            Names, organizations and places{" "}
            <span className="ml-1 rounded-full border border-azure-400/30 px-2 py-0.5 text-[11px] font-medium text-azure-300">
              {on ? "On" : "Optional"}
            </span>
          </h3>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            A small AI model that runs in {where().place}.{" "}
            {stored === "stored" || on ? (
              <>The model file is already stored in {where().store}, so nothing is downloaded.</>
            ) : (
              <>
                Turning it on downloads about {MODEL_DOWNLOAD_MB} MB once from huggingface.co and
                keeps it in {where().store}. Only those public files are fetched. Your text is never
                sent anywhere.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {status.state === "off" && (
            <button type="button" className="btn-primary !px-4 !py-2" onClick={ner.enable}>
              {stored === "stored"
                ? "Turn on"
                : `Download and turn on (${String(MODEL_DOWNLOAD_MB)} MB)`}
            </button>
          )}
          {on && sensitivity && onSensitivity && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <label
                htmlFor="sensitivity"
                className="text-xs tracking-wide text-slate-500 uppercase"
              >
                Sensitivity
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
                    {SENSITIVITY_LABEL[k]}
                  </option>
                ))}
              </select>
              <details className="max-w-xl text-xs leading-5 text-slate-500">
                <summary className="cursor-pointer py-1.5">What does this change?</summary>
                <span className="mt-1 block" data-testid="sensitivity-help">
                  {PROFILES[sensitivity].description}. {CALIBRATION_CAVEAT} Higher recall means more
                  false positives to review.
                  {sensitivity !== "balanced" &&
                    " It also reads lowercase words in Title Case, which finds names typed without capitals, at the cost of more false positives."}
                </span>
              </details>
            </div>
          )}

          {status.state === "error" && (
            <button type="button" className="btn-primary !px-4 !py-2" onClick={ner.enable}>
              Try again
            </button>
          )}
          {on && (
            <button type="button" className="btn-ghost !px-4 !py-2" onClick={ner.disable}>
              Turn off
            </button>
          )}
          {(stored === "stored" || on) && !busy && (
            <button type="button" className="btn-ghost !px-4 !py-2" onClick={ner.deleteModel}>
              Delete stored model
            </button>
          )}
        </div>
      </div>

      {busy && (
        <div className="mt-4" role="status" aria-live="polite">
          <div className="mb-1 flex justify-between text-xs text-slate-400">
            <span>{status.total === 0 ? "Starting…" : "Downloading and verifying…"}</span>
            {status.total > 0 && (
              <span>
                {mb(status.loaded)} / {mb(status.total)} MB
              </span>
            )}
          </div>
          <progress
            className="meter w-full"
            max={status.total > 0 ? status.total : undefined}
            value={status.total > 0 ? status.loaded : undefined}
            aria-label="Model download progress"
          />
        </div>
      )}

      {status.state === "error" && (
        <p role="alert" className="mt-3 text-sm text-red-300" data-testid="model-error">
          {status.integrity
            ? "The downloaded files did not match their expected checksums, so they were discarded and not used. "
            : "The model could not be loaded. "}
          <span className="text-red-300/80">{status.message}</span>
        </p>
      )}

      <details className="mt-3 text-xs leading-5 text-slate-500">
        <summary className="cursor-pointer py-1.5">About the model</summary>
        <p className="mt-1">
          Languages: {NER_MODEL.languages.join(", ")}. Model: {NER_MODEL.baseModel} (license{" "}
          {NER_MODEL.license}), int8, revision {NER_MODEL.revision.slice(0, 7)}. It is
          probabilistic: it misses names and mislabels others, and works best on properly
          capitalized text. Files are checked against pinned SHA-256 hashes before use.
        </p>
      </details>
    </section>
  );
}
