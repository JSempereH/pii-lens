/**
 * How many pages are read at once. Each OCR worker holds its own copy of the engine and the
 * language data, a few hundred MB while it works, so this stays small even on big machines.
 * One worker per two cores, between 1 and 3.
 */
export function ocrWorkers(
  cores: number = typeof navigator === "undefined" ? 2 : navigator.hardwareConcurrency,
): number {
  return Math.max(1, Math.min(3, Math.floor((Number.isFinite(cores) ? cores : 2) / 2)));
}
