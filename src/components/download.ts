import { getLang, translate } from "../i18n";
import { isDesktop, saveWithDialog } from "../core/desktop";

/**
 * Hands a file to the browser's download, without any network request. In the desktop app, whose
 * web view has no downloads, the system's save dialog asks where to write it instead.
 */
export function saveFile(filename: string, content: BlobPart, type: string): void {
  if (isDesktop()) {
    saveWithDialog(filename, content).catch((e: unknown) => {
      window.alert(
        translate(
          getLang(),
          "The file could not be saved: {0}",
          e instanceof Error ? e.message : String(e),
        ),
      );
    });
    return;
  }
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  // Revoking right after click() can cancel the download in Firefox and Safari: the click only
  // schedules it. The URL is local to this tab, so keeping it a little longer costs nothing.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

/** Text download with an explicit charset. */
export function saveText(filename: string, content: string, type = "text/plain"): void {
  saveFile(filename, content, `${type};charset=utf-8`);
}
