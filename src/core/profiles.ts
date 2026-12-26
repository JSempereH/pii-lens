import { DEFAULT_MASK_CONFIG } from "./mask/config";
import type { MaskConfig, MaskStrategy } from "./mask/operators";
import { reviewKey } from "./review";
import type { Term } from "./terms";
import { ENTITY_TYPES, type EntityType, type Span } from "./types";

/**
 * A profile is how a document is masked for one purpose: how each type is hidden, which types may stay
 * readable and, if the user wants, their own lists of terms. It never holds anything found in a document.
 */
export interface Profile {
  readonly name: string;
  readonly config: MaskConfig;
  /** Types that stay readable unless a person decides otherwise for a value. */
  readonly leave: readonly EntityType[];
  /** Terms to always mask. Absent when the profile says nothing about them. */
  readonly terms?: readonly Term[];
  /** Allowlist lines. Absent when the profile says nothing about them. */
  readonly allow?: readonly string[];
}

const BAR: MaskStrategy = { kind: "redact" };
const everyType = (strategy: MaskStrategy): MaskConfig =>
  Object.fromEntries(ENTITY_TYPES.map((t) => [t, strategy])) as Record<EntityType, MaskStrategy>;

export type BuiltinId = "default" | "publish" | "share" | "ai";

export const BUILTIN_PROFILES: Readonly<
  Record<BuiltinId, Profile & { readonly description: string }>
> = {
  default: {
    name: "Mask everything",
    description: "Every finding becomes a numbered tag. Nothing is left readable.",
    config: DEFAULT_MASK_CONFIG,
    leave: [],
  },
  publish: {
    name: "Publish",
    description:
      "Black bars, and identity documents as the AEPD recommends (***4567**). Organizations stay readable. In PDFs and images the whole number is covered.",
    config: { ...everyType(BAR), ID_NUMBER: { kind: "aepd" } },
    leave: ["ORG"],
  },
  share: {
    name: "Share with third parties",
    description:
      "People, places and organizations become numbered tags, so the text can still be followed. Numbers and contact details are covered with a bar.",
    config: {
      ...everyType(BAR),
      PERSON: { kind: "tag" },
      ADDRESS: { kind: "tag" },
      ORG: { kind: "tag" },
    },
    leave: [],
  },
  ai: {
    name: "Use with an AI",
    description:
      "Numbered tags for everything. The answer can be turned back into the original values on this device.",
    config: DEFAULT_MASK_CONFIG,
    leave: [],
  },
};

/**
 * Leaves the automatic findings of some types readable. They stay in the list as "rejected", so they are
 * counted, shown and can be masked one by one. A value a person confirmed or added by hand is masked.
 */
export function applyLeave(
  text: string,
  spans: readonly Span[],
  leave: ReadonlySet<EntityType>,
  confirmed: ReadonlySet<string>,
): Span[] {
  if (leave.size === 0) return [...spans];
  return spans.map((s) =>
    leave.has(s.type) &&
    s.detector !== "manual" &&
    s.detector !== "user" &&
    !confirmed.has(reviewKey(text, s))
      ? { ...s, status: "rejected" }
      : s,
  );
}

const SCHEMA = "pii-lens.profile.v1";
const MAX_FILE = 1_000_000;
const MAX_ITEMS = 5_000;

/** The file to keep or share. The lists are the user's own and can name people, so they are optional. */
export function profileFile(profile: Profile, withLists: boolean): string {
  const { name, config, leave, terms = [], allow = [] } = profile;
  return JSON.stringify(
    {
      schema: SCHEMA,
      name,
      config,
      leave,
      ...(withLists ? { warning: "The lists below can contain personal data.", terms, allow } : {}),
    },
    null,
    2,
  );
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isType = (v: unknown): v is EntityType => (ENTITY_TYPES as readonly unknown[]).includes(v);

function readStrategy(v: unknown): MaskStrategy {
  if (isRecord(v)) {
    switch (v.kind) {
      case "redact":
      case "tag":
      case "substitute":
      case "aepd":
        return { kind: v.kind };
      case "asterisk":
        if (Number.isInteger(v.keepLast) && (v.char === "*" || v.char === "X")) {
          const keepLast = Math.min(8, Math.max(0, v.keepLast as number));
          return { kind: "asterisk", keepLast, char: v.char };
        }
    }
  }
  throw new Error("The profile has a masking style this version does not know.");
}

/** Reads a profile file. Everything is checked: a wrong file must not quietly mask less. */
export function parseProfile(json: string): Profile {
  if (json.length > MAX_FILE) throw new Error("The profile file is too large.");
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error("This is not a PII Lens profile.");
  }
  if (!isRecord(data) || data.schema !== SCHEMA || !isRecord(data.config))
    throw new Error("This is not a PII Lens profile.");
  const { config, leave, terms, allow } = data;
  if (!Array.isArray(leave) || !leave.every(isType))
    throw new Error("The profile names a type of data this version does not know.");
  const lists = [terms, allow];
  if (lists.some((l) => l !== undefined && (!Array.isArray(l) || l.length > MAX_ITEMS)))
    throw new Error("The lists of the profile cannot be read.");
  const readTerm = (t: unknown): Term => {
    if (isRecord(t) && typeof t.text === "string" && isType(t.type))
      return { text: t.text, type: t.type };
    throw new Error("The lists of the profile cannot be read.");
  };
  return {
    name: typeof data.name === "string" ? data.name.slice(0, 80) : "",
    // A type the file does not mention (a newer version added it) is masked with a tag.
    config: Object.fromEntries(
      ENTITY_TYPES.map((t) => [
        t,
        config[t] === undefined ? { kind: "tag" } : readStrategy(config[t]),
      ]),
    ) as Record<EntityType, MaskStrategy>,
    leave,
    ...(terms !== undefined ? { terms: (terms as unknown[]).map(readTerm) } : {}),
    ...(allow !== undefined
      ? { allow: (allow as unknown[]).filter((a): a is string => typeof a === "string") }
      : {}),
  };
}
