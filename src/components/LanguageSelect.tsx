import { useEffect } from "react";
import { LANGS, setLang, useLang, useT, type Lang } from "../i18n";

export function LanguageSelect() {
  const t = useT();
  const lang = useLang();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <select
      className="field !py-1 text-xs"
      aria-label={t("Language")}
      value={lang}
      onChange={(e) => {
        setLang(e.target.value as Lang);
      }}
    >
      {LANGS.map((l) => (
        <option key={l.id} value={l.id} lang={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );
}
