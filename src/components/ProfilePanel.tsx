import { useRef, useState } from "react";
import {
  BUILTIN_PROFILES,
  parseProfile,
  profileFile,
  type BuiltinId,
  type Profile,
} from "../core/profiles";
import { useT } from "../i18n";
import { saveText } from "./download";

interface Props {
  /** The settings in use, with the user's lists. */
  readonly current: Profile;
  /** The built-in profile the settings still match, or null when they were changed or imported. */
  readonly builtin: BuiltinId | null;
  readonly onApply: (profile: Profile, builtin: BuiltinId | null) => void;
}

/** One choice for what the document is for, instead of a choice per type. */
export function ProfilePanel({ current, builtin, onApply }: Props) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [withLists, setWithLists] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const lists = (current.terms?.length ?? 0) + (current.allow?.length ?? 0);

  const load = async (chosen: File | undefined): Promise<void> => {
    if (!chosen) return;
    setError(null);
    try {
      onApply(parseProfile(await chosen.text()), null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (file.current) file.current.value = "";
    }
  };

  return (
    <section className="glass p-5" aria-label={t("Purpose")} data-testid="profile-panel">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="profile" className="text-sm font-semibold text-white">
          {t("What is the document for?")}
        </label>
        <select
          id="profile"
          className="field"
          value={builtin ?? "own"}
          onChange={(e) => {
            const id = e.target.value as BuiltinId | "own";
            setError(null);
            if (id !== "own") onApply(BUILTIN_PROFILES[id], id);
          }}
        >
          {(Object.keys(BUILTIN_PROFILES) as BuiltinId[]).map((id) => (
            <option key={id} value={id}>
              {t(BUILTIN_PROFILES[id].name)}
            </option>
          ))}
          {builtin === null && <option value="own">{current.name || t("Own settings")}</option>}
        </select>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            ref={file}
            type="file"
            className="sr-only"
            accept=".json,application/json"
            aria-label={t("Load a profile")}
            tabIndex={-1}
            onChange={(e) => {
              void load(e.target.files?.[0]);
            }}
          />
          <button
            type="button"
            className="btn-ghost !px-3 !py-1.5 !text-xs"
            onClick={() => file.current?.click()}
          >
            {t("Load profile")}
          </button>
          <button
            type="button"
            className="btn-ghost !px-3 !py-1.5 !text-xs"
            onClick={() => {
              const named = { ...current, name: current.name || t("Own settings") };
              saveText("pii-lens-profile.json", profileFile(named, withLists), "application/json");
            }}
          >
            {t("Save profile")}
          </button>
        </div>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-400" data-testid="profile-description">
        {builtin === null
          ? t("Your own settings. Save them to use them again: nothing is kept in the app.")
          : t(BUILTIN_PROFILES[builtin].description)}
      </p>
      {lists > 0 && (
        <label className="mt-2 flex items-center gap-2 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={withLists}
            onChange={(e) => {
              setWithLists(e.target.checked);
            }}
          />
          {t("Save my lists of terms too ({0}). They can contain personal data.", lists)}
        </label>
      )}
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-300">
          {t(error)}
        </p>
      )}
    </section>
  );
}
