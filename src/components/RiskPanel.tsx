import { useT } from "../i18n";
import type { RiskReport } from "../core/risk";

const STYLE = {
  low: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
  medium: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  high: "border-red-400/40 bg-red-400/10 text-red-300",
} as const;

/** Shows the re-identification checklist for the current decisions. Never a percentage. */
export function RiskPanel({ report }: { readonly report: RiskReport }) {
  const t = useT();
  return (
    <section
      className="glass p-5"
      aria-label={t("Re-identification risk")}
      data-testid="risk-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-white">{t("Re-identification check")}</h3>
        <span
          className={`rounded-full border px-3 py-1 text-xs font-semibold tracking-wide uppercase ${STYLE[report.level]}`}
          data-testid="risk-level"
          data-level={t(report.level)}
        >
          {t(report.level)}
          {report.incomplete && report.level === "low" ? t(", names not checked") : ""}
        </span>
      </div>
      {report.reasons.length > 0 ? (
        <ul className="mt-3 space-y-1.5 text-sm leading-6 text-slate-400">
          {report.reasons.map((r) => (
            <li key={r.code} className="flex gap-2" data-severity={r.severity}>
              <span
                aria-hidden
                className={
                  r.severity === "high"
                    ? "text-red-300"
                    : r.severity === "medium"
                      ? "text-amber-300"
                      : "text-azure-400"
                }
              >
                •
              </span>
              <span>{t(r.message)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-slate-400">
          {t(
            "Nothing left that this check can see. The masked text was scanned again and nothing was found.",
          )}
        </p>
      )}
      <p className="mt-3 text-xs leading-5 text-slate-500">
        {t(
          "A checklist, not a probability. Whether someone can be re-identified depends on who else shares these details and on what else is known about them, which one document cannot show.",
        )}
      </p>
    </section>
  );
}
