const ROWS = [
  { key: "name", value: "Maria Sanchez", mask: "[PERSON_1]" },
  { key: "email", value: "maria.sanchez@example.org", mask: "[EMAIL_1]" },
  { key: "phone", value: "+34 612 345 678", mask: "[PHONE_1]" },
  { key: "iban", value: "ES91 2100 0418 4502 0005 1332", mask: "[IBAN_1]" },
] as const;

/**
 * Looping, decorative demo of what the tool does: a scan line sweeps a made-up record and
 * each personal value is highlighted, then replaced by its mask. Pure CSS, so it costs no
 * script time, and a static masked state is shown when the visitor prefers reduced motion.
 */
export function MaskDemo() {
  const t = useT();
  return (
    <div
      className="glass demo p-4 sm:p-5"
      role="img"
      aria-label={t(
        "Example: a name, an email address, a phone number and an IBAN are found and replaced by masks",
      )}
      data-testid="mask-demo"
    >
      <div aria-hidden className="relative">
        <div className="mb-4 flex items-center justify-between text-xs">
          <span className="flex gap-1.5">
            <span className="size-2.5 rounded-full bg-white/15" />
            <span className="size-2.5 rounded-full bg-white/15" />
            <span className="size-2.5 rounded-full bg-white/15" />
          </span>
          <span className="relative font-mono text-azure-300">
            <span className="demo-chip-a">{t("scanning…")}</span>
            <span className="demo-chip-b absolute right-0 whitespace-nowrap">
              {t("4 values masked")}
            </span>
          </span>
        </div>
        <div className="relative overflow-hidden rounded-xl border border-white/10 bg-ink-900/70 p-4 font-mono text-[13px] sm:text-sm">
          <div className="demo-beam" />
          {ROWS.map((row, i) => (
            <div key={row.key} className="flex h-9 items-center gap-3">
              <span className="w-12 shrink-0 text-slate-600">{t(row.key)}</span>
              <span className={`demo-value demo-row-${String(i)} leading-6 text-slate-200`}>
                <span className="demo-orig">{row.value}</span>
                <span className="demo-mask">{row.mask}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
import { useT } from "../i18n";
