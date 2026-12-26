import { useT } from "../i18n";
import { applyAll } from "../core/mask/config";
import type { MaskConfig, MaskStrategy, MaskStrategyKind } from "../core/mask/operators";
import { ENTITY_TYPES, type EntityType } from "../core/types";
import { ENTITY_META } from "./entity";

interface Props {
  readonly config: MaskConfig;
  readonly counts: Readonly<Partial<Record<EntityType, number>>>;
  /** Types that stay readable unless a person masks a value. */
  readonly leave: ReadonlySet<EntityType>;
  readonly onChange: (config: MaskConfig, leave: ReadonlySet<EntityType>) => void;
}

const KIND_LABEL: Readonly<Record<MaskStrategyKind, string>> = {
  tag: "Tag, [TYPE_1]",
  redact: "Redact, black bar",
  asterisk: "Asterisks",
  substitute: "Substitute, realistic fake",
  aepd: "AEPD, four digits visible",
};

function strategyFor(kind: MaskStrategyKind, previous: MaskStrategy): MaskStrategy {
  if (kind === "asterisk") {
    return previous.kind === "asterisk" ? previous : { kind: "asterisk", keepLast: 0, char: "*" };
  }
  return { kind };
}

export function MaskControls({ config, counts, leave, onChange }: Props) {
  const t = useT();
  const present = ENTITY_TYPES.filter((t) => (counts[t] ?? 0) > 0);

  if (present.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        {t("Masking options appear once something is found.")}
      </p>
    );
  }

  const set = (type: EntityType, strategy: MaskStrategy): void => {
    const left = new Set(leave);
    left.delete(type);
    onChange({ ...config, [type]: strategy }, left);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="mask-all" className="text-xs tracking-wide text-slate-500 uppercase">
          {t("Set all types")}
        </label>
        <select
          id="mask-all"
          className="field"
          value=""
          onChange={(e) => {
            const kind = e.target.value as MaskStrategyKind | "";
            if (kind !== "") onChange(applyAll(kind), new Set());
          }}
        >
          <option value="">{t("Choose…")}</option>
          {(Object.keys(KIND_LABEL) as MaskStrategyKind[])
            .filter((k) => k !== "aepd")
            .map((k) => (
              <option key={k} value={k}>
                {t(KIND_LABEL[k])}
              </option>
            ))}
        </select>
      </div>

      <ul className="divide-y divide-white/5">
        {present.map((type) => {
          const strategy = config[type];
          const label = t(ENTITY_META[type].label);
          return (
            <li key={type} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className="flex min-w-36 items-center gap-2 text-sm text-slate-200">
                <span className={`hl ${ENTITY_META[type].className} !px-2 text-xs`}>{label}</span>
                <span className="font-mono text-xs text-slate-500">{counts[type]}</span>
              </span>
              <select
                aria-label={t("Masking for {0}", label)}
                className="field"
                value={leave.has(type) ? "leave" : strategy.kind}
                onChange={(e) => {
                  const chosen = e.target.value as MaskStrategyKind | "leave";
                  if (chosen === "leave") onChange(config, new Set([...leave, type]));
                  else set(type, strategyFor(chosen, strategy));
                }}
              >
                <option value="leave">{t("Leave readable")}</option>
                {(Object.keys(KIND_LABEL) as MaskStrategyKind[])
                  .filter((k) => k !== "aepd" || type === "ID_NUMBER")
                  .map((k) => (
                    <option key={k} value={k}>
                      {t(KIND_LABEL[k])}
                    </option>
                  ))}
              </select>
              {strategy.kind === "asterisk" && !leave.has(type) && (
                <>
                  <label className="flex items-center gap-2 text-xs text-slate-400">
                    {t("Keep last")}
                    <input
                      type="number"
                      min={0}
                      max={8}
                      aria-label={t("Characters to keep for {0}", label)}
                      className="field w-16"
                      value={strategy.keepLast}
                      onChange={(e) => {
                        const n = Math.min(8, Math.max(0, Math.floor(Number(e.target.value) || 0)));
                        set(type, { ...strategy, keepLast: n });
                      }}
                    />
                  </label>
                  <select
                    aria-label={t("Mask character for {0}", label)}
                    className="field"
                    value={strategy.char}
                    onChange={(e) => {
                      set(type, { ...strategy, char: e.target.value === "X" ? "X" : "*" });
                    }}
                  >
                    <option value="*">*</option>
                    <option value="X">X</option>
                  </select>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
