import type { MaskConfig } from "./mask/operators";
import type { MaskSegment } from "./mask/operators";
import { reviewKey } from "./review";
import type { RiskReport } from "./risk";
import type { DetectorKind, EntityType, Span, SpanStatus } from "./types";

export const AUDIT_SCHEMA = "pii-lens.audit.v1";

export interface AuditInput {
  readonly text: string;
  /** Spans after review (rejected ones included, with status "rejected"). */
  readonly spans: readonly Span[];
  readonly config: MaskConfig;
  readonly segments: readonly MaskSegment[];
  readonly versions: {
    readonly app: string;
    readonly rules: string;
    /** Present only when the model layer ran. */
    readonly model?: string | undefined;
    /** Present only when the desktop app's extended detection ran. */
    readonly extended?: string | undefined;
  };
  readonly userTerms: number;
  readonly manualTerms: number;
  /** Allowlist entries in use and how many automatic findings they silenced. */
  readonly allowlist?: { readonly entries: number; readonly suppressed: number } | undefined;
  readonly substituteSeedUsed: boolean;
  readonly risk?: RiskReport | undefined;
  /** Model sensitivity profile, when the model layer ran. */
  readonly sensitivity?: string | undefined;
  readonly now?: Date;
}

export interface AuditFinding {
  readonly start: number;
  readonly end: number;
  readonly length: number;
  readonly type: EntityType;
  readonly detector: DetectorKind;
  readonly rule: string | null;
  readonly score: number;
  readonly status: SpanStatus;
  /** What the output contains instead (a tag, a bar, asterisks, or "substitute"). Never the original. */
  readonly operator: string;
  /** Same number = same value, without revealing the value. */
  readonly valueGroup: number;
}

/**
 * Builds the audit report. By design it contains no original text, no hashes of
 * values (hashes of short strings can be guessed), and no substitute values.
 * Offsets and lengths are included because they are needed to audit a decision.
 */
export function buildAuditReport(input: AuditInput): Record<string, unknown> {
  const groups = new Map<string, number>();
  const maskedSegments = input.segments.filter((s) => s.kind === "masked");

  const findings: AuditFinding[] = [...input.spans]
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((s) => {
      const key = reviewKey(input.text, s);
      let group = groups.get(key);
      if (group === undefined) {
        group = groups.size + 1;
        groups.set(key, group);
      }
      const rejected = s.status === "rejected";
      const strategy = input.config[s.type];
      return {
        start: s.start,
        end: s.end,
        length: s.end - s.start,
        type: s.type,
        detector: s.detector,
        rule: s.ruleId ?? null,
        score: s.score,
        status: s.status,
        operator: rejected ? "none (ignored by user)" : strategy.kind,
        valueGroup: group,
      };
    });

  const count = (pick: (f: AuditFinding) => string): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const f of findings) out[pick(f)] = (out[pick(f)] ?? 0) + 1;
    return out;
  };

  return {
    schema: AUDIT_SCHEMA,
    generatedAt: (input.now ?? new Date()).toISOString(),
    tool: {
      name: "PII Lens",
      app: input.versions.app,
      rules: input.versions.rules,
      model: input.versions.model ?? null,
      extended: input.versions.extended ?? null,
    },
    document: { characters: input.text.length },
    layers: {
      rules: true,
      model: input.versions.model !== undefined,
      extended: input.versions.extended !== undefined,
      userTerms: input.userTerms,
      manualTerms: input.manualTerms,
      allowlistEntries: input.allowlist?.entries ?? 0,
      allowlistSuppressed: input.allowlist?.suppressed ?? 0,
    },
    maskConfig: input.config,
    modelSensitivity: input.sensitivity ?? null,
    risk: input.risk
      ? {
          level: input.risk.level,
          incomplete: input.risk.incomplete,
          reasons: input.risk.reasons.map((r) => ({ code: r.code, severity: r.severity })),
          note: "A checklist, not a probability of re-identification.",
        }
      : null,
    substitutesRandomSeed: input.substituteSeedUsed,
    summary: {
      findings: findings.length,
      masked: maskedSegments.length,
      ignoredByUser: findings.filter((f) => f.status === "rejected").length,
      distinctValues: groups.size,
      byType: count((f) => f.type),
      byDetector: count((f) => f.detector),
    },
    findings,
    notices: [
      "Automated detection misses things. This report lists what was found and decided, not what is absent.",
      "Pseudonymized or substituted data can still be personal data under the GDPR.",
      "This report contains no original text, no hashes of values and no substitute values.",
    ],
  };
}
