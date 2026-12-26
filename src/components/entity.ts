import { TYPE_LABEL } from "../core/certificate";
import type { EntityType } from "../core/types";

interface EntityMeta {
  readonly label: string;
  /** Static class names, so Tailwind and the CSP-friendly stylesheet can see them. */
  readonly className: string;
}

export const ENTITY_META: Readonly<Record<EntityType, EntityMeta>> = {
  PERSON: { label: TYPE_LABEL.PERSON, className: "hl-person" },
  EMAIL: { label: TYPE_LABEL.EMAIL, className: "hl-email" },
  PHONE: { label: TYPE_LABEL.PHONE, className: "hl-phone" },
  ADDRESS: { label: TYPE_LABEL.ADDRESS, className: "hl-address" },
  ORG: { label: TYPE_LABEL.ORG, className: "hl-org" },
  DATE: { label: TYPE_LABEL.DATE, className: "hl-date" },
  ID_NUMBER: { label: TYPE_LABEL.ID_NUMBER, className: "hl-id" },
  IBAN: { label: TYPE_LABEL.IBAN, className: "hl-iban" },
  CREDIT_CARD: { label: TYPE_LABEL.CREDIT_CARD, className: "hl-card" },
  IP: { label: TYPE_LABEL.IP, className: "hl-ip" },
  URL: { label: TYPE_LABEL.URL, className: "hl-url" },
  CUSTOM: { label: TYPE_LABEL.CUSTOM, className: "hl-custom" },
};

export type Confidence = "high" | "medium" | "low";

export function confidenceOf(score: number): Confidence {
  if (score >= 0.9) return "high";
  if (score >= 0.7) return "medium";
  return "low";
}

export const CONFIDENCE_LABEL: Readonly<Record<Confidence, string>> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};
