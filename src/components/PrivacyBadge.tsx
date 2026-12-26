import { useT } from "../i18n";
import { where } from "../core/desktop";

export function PrivacyBadge() {
  const t = useT();
  return (
    <span
      className="inline-flex items-center gap-2 rounded-full border border-azure-400/30 bg-azure-500/10 px-3 py-1 text-xs font-medium text-azure-300"
      data-testid="privacy-badge"
    >
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-azure-400/60" />
        <span className="relative inline-flex size-2 rounded-full bg-azure-400" />
      </span>
      {t(where().badge)}
    </span>
  );
}
