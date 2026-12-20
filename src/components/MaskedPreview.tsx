import type { MaskSegment } from "../core/mask/operators";
import { ENTITY_META } from "./entity";

export function MaskedPreview({ segments }: { readonly segments: readonly MaskSegment[] }) {
  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === "masked" && seg.type ? (
          <span key={i} className={`hl hl-pop ${ENTITY_META[seg.type].className}`}>
            {seg.output}
          </span>
        ) : (
          seg.output
        ),
      )}
    </>
  );
}
