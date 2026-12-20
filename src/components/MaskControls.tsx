import { applyAll } from "../core/mask/config";
import type { MaskConfig, MaskStrategy, MaskStrategyKind } from "../core/mask/operators";
import { ENTITY_TYPES, type EntityType } from "../core/types";
import { ENTITY_META } from "./entity";

interface Props {
  readonly config: MaskConfig;
  readonly counts: Readonly<Partial<Record<EntityType, number>>>;
  readonly onChange: (config: MaskConfig) => void;
}

const KIND_LABEL: Readonly<Record<MaskStrategyKind, string>> = {
  tag: "Tag, [TYPE_1]",
  redact: "Redact, black bar",
  asterisk: "Asterisks",
  substitute: "Substitute, realistic fake",
};

function strategyFor(kind: MaskStrategyKind, previous: MaskStrategy): MaskStrategy {
  if (kind === "asterisk") {
    return previous.kind === "asterisk" ? previous : { kind: "asterisk", keepLast: 0, char: "*" };
  }
  return { kind };
}

export function MaskControls({ config, counts, onChange }: Props) {
  const present = ENTITY_TYPES.filter((t) => (counts[t] ?? 0) > 0);

  if (present.length === 0) {
    return (
      <p className="text-sm text-slate-500">Masking options appear once something is found.</p>
    );
  }

  const set = (type: EntityType, strategy: MaskStrategy): void => {
    onChange({ ...config, [type]: strategy });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="mask-all" className="text-xs tracking-wide text-slate-500 uppercase">
          Set all types
        </label>
        <select
          id="mask-all"
          className="field"
          value=""
          onChange={(e) => {
            const kind = e.target.value as MaskStrategyKind | "";
            if (kind !== "") onChange(applyAll(kind));
          }}
        >
          <option value="">Choose…</option>
          {(Object.keys(KIND_LABEL) as MaskStrategyKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </div>

      <ul className="divide-y divide-white/5">
        {present.map((type) => {
          const strategy = config[type];
          const label = ENTITY_META[type].label;
          return (
            <li key={type} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className="flex min-w-36 items-center gap-2 text-sm text-slate-200">
                <span className={`hl ${ENTITY_META[type].className} !px-2 text-xs`}>{label}</span>
                <span className="font-mono text-xs text-slate-500">{counts[type]}</span>
              </span>
              <select
                aria-label={`Masking for ${label}`}
                className="field"
                value={strategy.kind}
                onChange={(e) => {
                  set(type, strategyFor(e.target.value as MaskStrategyKind, strategy));
                }}
              >
                {(Object.keys(KIND_LABEL) as MaskStrategyKind[]).map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
              {strategy.kind === "asterisk" && (
                <>
                  <label className="flex items-center gap-2 text-xs text-slate-400">
                    Keep last
                    <input
                      type="number"
                      min={0}
                      max={8}
                      aria-label={`Characters to keep for ${label}`}
                      className="field w-16"
                      value={strategy.keepLast}
                      onChange={(e) => {
                        const n = Math.min(8, Math.max(0, Math.floor(Number(e.target.value) || 0)));
                        set(type, { ...strategy, keepLast: n });
                      }}
                    />
                  </label>
                  <select
                    aria-label={`Mask character for ${label}`}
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
