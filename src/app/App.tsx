import { APP_VERSION } from "../core/version";
import { MaskDemo } from "../components/MaskDemo";
import { Logo } from "../components/Logo";
import { PrivacyBadge } from "../components/PrivacyBadge";
import { Workspace } from "../components/Workspace";
import { LIMITS, PRINCIPLES } from "./principles";

export function App() {
  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 sm:px-6">
      <header className="flex items-center justify-between py-6">
        <div className="flex items-center gap-3">
          <Logo />
          <span className="text-lg font-semibold tracking-tight text-white">PII Lens</span>
        </div>
        <PrivacyBadge />
      </header>

      <main className="flex-1">
        <section className="grid items-center gap-8 pt-4 pb-8 lg:grid-cols-[1.1fr_1fr] lg:gap-12 lg:pb-10">
          <div>
            <h1 className="text-gradient max-w-xl text-4xl leading-[1.05] font-semibold sm:text-5xl">
              Mask it before you share it.
            </h1>
            <p className="mt-4 max-w-lg text-base leading-7 text-slate-400">
              Paste text or open a file. Personal data is highlighted and masked as you type, and
              nothing leaves your device.
            </p>
          </div>
          <MaskDemo />
        </section>

        <Workspace />

        <details className="glass group my-10 p-5 sm:p-6" data-testid="about">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-white">
            <span>
              How it works, privacy, and what this tool cannot do
              <span className="ml-2 font-normal text-slate-400">read before you rely on it</span>
            </span>
            <span aria-hidden className="text-slate-400 transition group-open:rotate-180">
              ▾
            </span>
          </summary>

          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PRINCIPLES.map((p) => (
              <article key={p.title} className="rounded-xl border border-white/10 p-5">
                <div className="mb-3 h-1 w-8 rounded-full bg-gradient-to-r from-azure-300 to-azure-600" />
                <h3 className="text-base font-semibold text-white">{p.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-400">{p.body}</p>
              </article>
            ))}
          </div>

          <div className="mt-6" data-testid="limits">
            <h2 id="limits" className="text-base font-semibold text-white">
              What this tool cannot do
            </h2>
            <ul className="mt-3 grid gap-x-8 gap-y-3 text-sm leading-6 text-slate-400 md:grid-cols-2">
              {LIMITS.map((l) => (
                <li key={l} className="flex gap-2">
                  <span aria-hidden className="text-azure-400">
                    •
                  </span>
                  <span>{l}</span>
                </li>
              ))}
            </ul>
          </div>
        </details>
      </main>

      <footer className="border-t border-white/10 py-8 text-sm leading-6 text-slate-500">
        <p className="mb-2 font-mono text-xs text-slate-600">PII Lens v{APP_VERSION}</p>
        <p data-testid="disclaimer">
          PII Lens is a detection and redaction aid, not a guarantee of anonymization. Pseudonymized
          data, including hashed values, remains personal data under the GDPR. Always review the
          result before sharing a document.
        </p>
      </footer>
    </div>
  );
}
