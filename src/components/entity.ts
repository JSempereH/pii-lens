import type { EntityType } from "../core/types";

interface EntityMeta {
  readonly label: string;
  /** Static class names, so Tailwind and the CSP-friendly stylesheet can see them. */
  readonly className: string;
}

export const ENTITY_META: Readonly<Record<EntityType, EntityMeta>> = {
  PERSON: { label: "Person", className: "hl-person" },
  EMAIL: { label: "Email", className: "hl-email" },
  PHONE: { label: "Phone", className: "hl-phone" },
  ADDRESS: { label: "Address / place", className: "hl-address" },
  ORG: { label: "Organization", className: "hl-org" },
  DATE: { label: "Date", className: "hl-date" },
  ID_NUMBER: { label: "ID number", className: "hl-id" },
  IBAN: { label: "IBAN", className: "hl-iban" },
  CREDIT_CARD: { label: "Credit card", className: "hl-card" },
  IP: { label: "IP address", className: "hl-ip" },
  URL: { label: "URL", className: "hl-url" },
  CUSTOM: { label: "Custom", className: "hl-custom" },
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
