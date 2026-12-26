import { locale, useT } from "../i18n";
import { useMemo, useState } from "react";
import { useCopy } from "../hooks/useCopy";
import { saveText } from "./download";
import { mappingFile, restore, type MappingEntry } from "../core/mask/mapping";
import { where } from "../core/desktop";

/**
 * Puts the original values back into a text that still has our placeholders, for example the
 * answer of a chat tool to a masked prompt. Everything stays in this tab: the mapping is kept in
 * memory and disappears when the page closes, unless the user downloads it.
 */
export function RestorePanel({ mapping }: { readonly mapping: readonly MappingEntry[] }) {
  const t = useT();
  const [reply, setReply] = useState("");
  const { copied, copy } = useCopy();
  const result = useMemo(() => restore(reply, mapping), [reply, mapping]);

  return (
    <details className="glass group p-5" data-testid="restore-panel">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-white">
        <span>
          {t("Restore after an AI chat")}
          <span className="ml-2 font-normal text-slate-400">
            {t("put the original values back into a reply")}
          </span>
        </span>
        <span aria-hidden className="text-slate-400 transition group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="mt-4 space-y-3">
        <p className="text-xs leading-5 text-slate-500">
          {t("Paste a text that contains the placeholders of the masked text above (")}
          {mapping.length.toLocaleString(locale())}
          {t(" known). They are replaced by the original values here, in ")}
          {t(where().place)}
          {t(
            ". The result is personal data again. The masked text you share is pseudonymized, not anonymous, because this mapping can reverse it.",
          )}
        </p>
        <label className="block text-sm font-medium text-slate-300" htmlFor="restore-input">
          {t("Text with placeholders")}
        </label>
        <textarea
          id="restore-input"
          className="field min-h-28 w-full resize-y p-3 font-mono text-sm leading-6"
          spellCheck={false}
          value={reply}
          onChange={(e) => {
            setReply(e.target.value);
          }}
        />
        {reply !== "" && (
          <div className="space-y-2" data-testid="restore-result">
            <p className="text-xs leading-5 text-slate-400" role="status">
              {result.restored.toLocaleString(locale())}{" "}
              {result.restored === 1 ? t("placeholder") : t("placeholders")}
              {t(" restored.")}
              {result.unknown.length > 0 && (
                <>
                  {t(" Not in this mapping, left as they are: ")}
                  {result.unknown.join(", ")}.
                </>
              )}
            </p>
            <pre
              className="field max-h-64 overflow-auto p-3 font-mono text-sm leading-6 whitespace-pre-wrap"
              data-testid="restore-output"
            >
              {result.text}
            </pre>
            <button
              type="button"
              className="btn-ghost !px-3 !py-1.5 !text-xs"
              onClick={() => {
                copy(result.text);
              }}
            >
              {copied ? t("Copied") : t("Copy restored text")}
            </button>
          </div>
        )}
        <div className="border-t border-white/10 pt-3 text-xs leading-5 text-slate-500">
          <button
            type="button"
            className="btn-ghost !px-3 !py-1.5 !text-xs"
            onClick={() => {
              saveText("pii-lens-mapping.json", mappingFile(mapping), "application/json");
            }}
          >
            {t("Download mapping (contains the original values)")}
          </button>
          <p className="mt-2">
            {t(
              "Without this file, the placeholders cannot be restored after you close the page. Keep it as safe as the original document.",
            )}
          </p>
        </div>
      </div>
    </details>
  );
}
