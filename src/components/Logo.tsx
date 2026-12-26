export function Logo({ className = "size-9" }: { className?: string }) {
  const t = useT();
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label={t("PII Lens logo")}>
      <defs>
        <linearGradient id="logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#000" />
          <stop offset="1" stopColor="#000" />
        </linearGradient>
      </defs>
      <circle cx="28" cy="28" r="14" fill="none" stroke="url(#logo-g)" strokeWidth="6" />
      <path d="M38.5 38.5 52 52" stroke="url(#logo-g)" strokeWidth="6" strokeLinecap="round" />
      <rect
        x="20"
        y="25"
        width="16"
        height="6"
        rx="3"
        fill="#fff"
        stroke="#000"
        strokeWidth="1.5"
      />
    </svg>
  );
}
import { useT } from "../i18n";
