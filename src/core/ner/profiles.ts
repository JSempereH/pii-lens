import calibration from "./calibration.json";
import type { RecaseMode } from "./recase";

/**
 * Sensitivity profiles for the model layer. The thresholds are produced by
 * `python -m pii_eval calibrate` (conformal calibration on a synthetic split,
 * see docs/decisions/0008-calibration.md). They are data, not code: regenerate
 * the JSON and the app follows.
 */
export type Sensitivity = "balanced" | "high-recall" | "max-recall";

export interface Profile {
  readonly description: string;
  /** Target miss rate on exchangeable data, when the profile is calibrated. */
  readonly alpha?: number;
  /** Decision threshold per model label (PER, ORG, LOC). */
  readonly thresholds: Readonly<Record<string, number>>;
}

export const PROFILES = calibration.profiles as Readonly<Record<Sensitivity, Profile>>;
export const CALIBRATION_CAVEAT = calibration.caveat;
export const CALIBRATION_META = calibration.calibration;

export const SENSITIVITY_LABEL: Readonly<Record<Sensitivity, string>> = {
  balanced: "Balanced",
  "high-recall": "High recall",
  "max-recall": "Maximum recall",
};

/**
 * How each profile reads lowercase text. Balanced recases sentences that have no capitals.
 * The two recall profiles also read every lowercase word in Title Case and keep the stronger
 * reading, so "Hola, soy maria sanchez y vivo en Madrid" is caught, at a cost in precision.
 */
export const RECASE_FOR: Readonly<Record<Sensitivity, RecaseMode>> = {
  balanced: "auto",
  "high-recall": "aggressive",
  "max-recall": "aggressive",
};
