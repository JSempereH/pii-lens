import { invoke } from "@tauri-apps/api/core";
import type { ExtendedEntity, ExtendedState } from "./ner/extended";

/**
 * The desktop app (desktop/app) shows this same build in a native window. These calls reach its
 * Rust side over Tauri's IPC, which stays inside the app: no network. In a browser `isDesktop()` is
 * false and nothing here is used.
 */
export function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Where the app runs, for the sentences that say so. The desktop app shows the same pages, and
 * "in this tab" or "in this browser" would not be true there.
 */
export function where(): {
  readonly place: string;
  readonly store: string;
  readonly badge: string;
} {
  return isDesktop()
    ? { place: "this window", store: "this app", badge: "Runs 100% on this computer" }
    : { place: "this tab", store: "this browser", badge: "Runs 100% in your browser" };
}

type NativeState =
  | { state: "loading" }
  | { state: "ready" }
  | { state: "missing"; dir: string }
  | { state: "failed"; message: string };

export async function extendedStatus(): Promise<ExtendedState> {
  if (!isDesktop()) return { state: "unavailable" };
  return invoke<NativeState>("extended_status");
}

export function extendedDetect(
  text: string,
  labels: readonly string[],
  threshold: number,
): Promise<readonly ExtendedEntity[]> {
  return invoke<ExtendedEntity[]>("extended_detect", { text, labels, threshold });
}

/** Opens the system's save dialog and writes the bytes. False when the user cancels. */
export async function saveWithDialog(filename: string, content: BlobPart): Promise<boolean> {
  const bytes = new Uint8Array(await new Blob([content]).arrayBuffer());
  return invoke<boolean>("save_file", bytes, {
    headers: { "x-filename": encodeURIComponent(filename) },
  });
}
