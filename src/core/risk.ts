import type { Casing } from "./casing";
import type { MaskConfig, MaskSegment } from "./mask/operators";
import { findRuleSpans } from "./rules";
import type { EntityType, Span } from "./types";

/**
 * Re-identification risk of the masked output. This is a transparent checklist,
 * NOT a probability. A real estimate needs a population model (how many other
 * people share these attributes), which one document cannot provide, and k-anonymity
 * cannot be computed from a single text. What we can do honestly:
 *
 *  1. count direct identifiers that stay in the text (names, emails, numbers),
 *  2. flag combinations of quasi-identifiers that stay (date + place + employer
 *     is the classic recipe: Sweeney showed birth date, ZIP code and sex alone
 *     identify most of the US population),
 *  3. scan the FINAL masked text again and report anything still detected,
 *  4. say what was not checked.
 */
export type RiskLevel = "low" | "medium" | "high";

export interface RiskReason {
  readonly code:
    | "direct-kept"
    | "direct-partial"
    | "quasi-combination"
    | "quasi-single"
    | "rescan-hit"
    | "not-checked-names"
    | "casing"
    | "substitutes"
    | "aepd";
  readonly severity: "high" | "medium" | "info";
  readonly message: string;
}

export interface RiskReport {
  readonly level: RiskLevel;
  /** True when a whole class of identifiers could not be checked (the model is off). */
  readonly incomplete: boolean;
  readonly reasons: readonly RiskReason[];
  readonly counts: {
    readonly directKept: number;
    readonly directPartial: number;
    readonly quasiKept: readonly EntityType[];
    readonly rescanHits: number;
  };
}

const DIRECT: ReadonlySet<EntityType> = new Set<EntityType>([
  "PERSON",
  "EMAIL",
  "PHONE",
  "IBAN",
  "CREDIT_CARD",
  "ID_NUMBER",
  "IP",
  "URL",
  "CUSTOM",
]);
const QUASI: ReadonlySet<EntityType> = new Set<EntityType>(["DATE", "ADDRESS", "ORG"]);
const LABEL: Readonly<Record<EntityType, string>> = {
  PERSON: "names",
  EMAIL: "email addresses",
  PHONE: "phone numbers",
  ADDRESS: "places or addresses",
  ORG: "organizations",
  DATE: "dates",
  ID_NUMBER: "ID numbers",
  IBAN: "IBANs",
  CREDIT_CARD: "card numbers",
  IP: "IP addresses",
  URL: "URLs",
  CUSTOM: "custom terms",
};

export interface RiskInput {
  readonly spans: readonly Span[];
  readonly config: MaskConfig;
  readonly segments: readonly MaskSegment[];
  readonly modelOn: boolean;
  /** Casing of the analysed text. Non-cased text makes the model unreliable. */
  readonly casing?: Casing;
}

/** Output ranges (in the masked text) that are mask tokens, and ranges of text the user chose to keep. */
function outputRanges(input: RiskInput): { masked: [number, number][]; kept: [number, number][] } {
  const masked: [number, number][] = [];
  let at = 0;
  for (const s of input.segments) {
    const end = at + s.output.length;
    const kind = s.type ? input.config[s.type].kind : "tag";
    if (s.kind === "masked" && kind !== "asterisk") masked.push([at, end]);
    at = end;
  }
  // Rejected spans sit in plain segments. Find them by walking spans in order with the length shift.
  const kept: [number, number][] = [];
  let shift = 0;
  const ordered = [...input.spans].sort((a, b) => a.start - b.start);
  const maskedSegments = input.segments.filter((s) => s.kind === "masked");
  let m = 0;
  for (const span of ordered) {
    if (span.status === "rejected") {
      kept.push([span.start + shift, span.end + shift]);
    } else {
      const seg = maskedSegments[m++];
      if (seg) shift += seg.output.length - (span.end - span.start);
    }
  }
  return { masked, kept };
}

const overlaps = (a: [number, number], r: readonly [number, number][]): boolean =>
  r.some(([s, e]) => a[0] < e && s < a[1]);

export function assessRisk(input: RiskInput): RiskReport {
  const reasons: RiskReason[] = [];
  let directKept = 0;
  let directPartial = 0;
  const quasiKept = new Set<EntityType>();

  for (const s of input.spans) {
    const rejected = s.status === "rejected";
    if (DIRECT.has(s.type)) {
      if (rejected) directKept++;
      else {
        const strategy = input.config[s.type];
        if (strategy.kind === "asterisk" && strategy.keepLast > 0) directPartial++;
      }
    } else if (QUASI.has(s.type) && rejected) {
      quasiKept.add(s.type);
    }
  }

  if (directKept > 0) {
    reasons.push({
      code: "direct-kept",
      severity: "high",
      message: `${String(directKept)} direct identifier(s) were ignored and stay in the text.`,
    });
  }
  if (directPartial > 0) {
    reasons.push({
      code: "direct-partial",
      severity: "medium",
      message: `${String(directPartial)} direct identifier(s) keep their last characters visible.`,
    });
  }

  // Second pass over the final text. Mask tokens and values the user kept on purpose are excluded.
  const output = input.segments.map((s) => s.output).join("");
  const { masked, kept } = outputRanges(input);
  const hits = findRuleSpans(output).filter(
    (h) =>
      DIRECT.has(h.type) &&
      !overlaps([h.start, h.end], masked) &&
      !overlaps([h.start, h.end], kept),
  );
  if (hits.length > 0) {
    reasons.push({
      code: "rescan-hit",
      severity: "high",
      message: `A second scan of the masked text still finds ${String(hits.length)} identifier(s). Check the masking options.`,
    });
  }

  const quasi = [...quasiKept];
  if (quasi.length >= 2) {
    reasons.push({
      code: "quasi-combination",
      severity: "medium",
      message: `${quasi.map((t) => LABEL[t]).join(", ")} stay in the text. Combinations like this can single a person out even without a name.`,
    });
  } else if (quasi[0] !== undefined) {
    reasons.push({
      code: "quasi-single",
      severity: "info",
      message: `${LABEL[quasi[0]]} stay in the text. Alone this is usually low risk, together with other details it may not be.`,
    });
  }

  if (Object.values(input.config).some((c) => c.kind === "substitute")) {
    reasons.push({
      code: "substitutes",
      severity: "info",
      message:
        "Substitutes keep the text readable but are pseudonymization, not anonymization: what remains can still identify people.",
    });
  }
  if (input.config.ID_NUMBER.kind === "aepd" && input.spans.some((s) => s.type === "ID_NUMBER")) {
    reasons.push({
      code: "aepd",
      severity: "info",
      message:
        "Identity documents keep four digits, as the AEPD recommends for publications that name people. Together with the name they still identify someone.",
    });
  }
  if (input.modelOn && input.casing && input.casing !== "cased") {
    reasons.push({
      code: "casing",
      severity: "info",
      message: `The text is all ${input.casing}, so names were read in Title Case. That worked on our test text but is less reliable on real text.`,
    });
  }
  if (!input.modelOn) {
    reasons.push({
      code: "not-checked-names",
      severity: "info",
      message:
        "Names, organizations and places were not checked, because the language model is off.",
    });
  }

  const level: RiskLevel = reasons.some((r) => r.severity === "high")
    ? "high"
    : reasons.some((r) => r.severity === "medium")
      ? "medium"
      : "low";
  return {
    level,
    incomplete: !input.modelOn,
    reasons,
    counts: { directKept, directPartial, quasiKept: quasi, rescanHits: hits.length },
  };
}
