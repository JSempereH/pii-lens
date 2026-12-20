import { ENTITY_TYPES, type EntityType } from "../types";
import type { MaskConfig, MaskStrategy, MaskStrategyKind } from "./operators";

const TAG: MaskStrategy = { kind: "tag" };

function uniform(strategy: MaskStrategy): MaskConfig {
  return Object.fromEntries(ENTITY_TYPES.map((t) => [t, strategy])) as Record<
    EntityType,
    MaskStrategy
  >;
}

/** Tags for everything by default: readable and length-neutral. */
export const DEFAULT_MASK_CONFIG: MaskConfig = uniform(TAG);

/** A config where every type uses the same operator (asterisks keep nothing). */
export function applyAll(kind: MaskStrategyKind): MaskConfig {
  if (kind === "asterisk") return uniform({ kind: "asterisk", keepLast: 0, char: "*" });
  return uniform({ kind });
}

export function withStrategy(
  config: MaskConfig,
  type: EntityType,
  strategy: MaskStrategy,
): MaskConfig {
  return { ...config, [type]: strategy };
}
