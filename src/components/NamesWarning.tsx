import { MODEL_DOWNLOAD_MB } from "../core/ner/model-cache";
import type { NerControls } from "../hooks/useNer";
import { useT } from "../i18n";

/**
 * Shown next to the result while no language model is on: the output looks finished, and most names are
 * still in it.
 */
export function NamesWarning({ ner }: { readonly ner: NerControls }) {
  const t = useT();
  const loading = ner.status.state === "loading";
  return (
    <section
      role="status"
      aria-label={t("Names are not being looked for")}
      className="flex flex-wrap items-center justify-between gap-4 rounded-xl border-2 border-amber-400 bg-amber-400/10 p-5"
      data-testid="names-warning"
    >
      <div className="max-w-2xl">
        <h3 className="text-sm font-semibold text-white">
          {loading
            ? t("Names are not hidden yet: the language model is loading")
            : t("Most names are not hidden in this result")}
        </h3>
        <p className="mt-1 text-sm leading-6 text-slate-300">
          {t(
            "Only data with a recognizable format is being looked for: identity numbers, accounts, phones, emails, dates. Names of people, places and many organizations need the language model.",
          )}
        </p>
      </div>
      {!loading && (
        <button type="button" className="btn-primary !px-4 !py-2" onClick={ner.enable}>
          {ner.stored === "stored"
            ? t("Look for names")
            : t("Look for names (downloads {0} MB once)", MODEL_DOWNLOAD_MB)}
        </button>
      )}
    </section>
  );
}
