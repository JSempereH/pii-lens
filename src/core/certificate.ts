import type { Candidate } from "./candidates";
import type { LoadedDocument, RedactionResult } from "./documents";
import { explainSpan } from "./explain";
import type { MaskConfig, MaskStrategyKind } from "./mask/operators";
import type { EntityType } from "./types";

/**
 * A readable record of what was done to one or more files, to keep next to them or hand to whoever asks.
 * One self-contained HTML page (no scripts, prints well). Like the audit report, it holds no original
 * value: a row says what kind of value it was, where, why it was found, how it was hidden and who decided.
 */
export interface CertificateFile {
  /** Name of the output, already free of personal data (`safeFilename`). */
  readonly name: string;
  readonly kind: LoadedDocument["kind"] | "text";
  readonly sourceSha256: string;
  readonly outputSha256: string;
  readonly candidates: readonly Candidate[];
  /** Values a person left readable, by `reviewKey`. The rest of the readable ones are the profile's. */
  readonly ignored: ReadonlySet<string>;
  readonly leave: ReadonlySet<EntityType>;
  readonly verification: RedactionResult["verification"];
  readonly notices: readonly string[];
}

export interface CertificateInput {
  readonly files: readonly CertificateFile[];
  readonly config: MaskConfig;
  readonly profile: string;
  readonly versions: {
    readonly app: string;
    readonly rules: string;
    readonly model?: string | undefined;
    readonly extended?: string | undefined;
  };
  readonly now?: Date;
}

type Tr = (message: string, ...params: readonly (string | number)[]) => string;

const HOW: Readonly<Record<MaskStrategyKind, string>> = {
  tag: "Numbered tag",
  redact: "Black bar",
  asterisk: "Asterisks",
  substitute: "Realistic substitute",
  aepd: "Four digits visible (AEPD), other numbers with a bar",
};

export const TYPE_LABEL: Readonly<Record<EntityType, string>> = {
  PERSON: "Person",
  EMAIL: "Email",
  PHONE: "Phone",
  ADDRESS: "Address / place",
  ORG: "Organization",
  DATE: "Date",
  ID_NUMBER: "ID number",
  IBAN: "IBAN",
  CREDIT_CARD: "Credit card",
  IP: "IP address",
  URL: "URL",
  CUSTOM: "Custom",
};

const html = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

function decidedBy(c: Candidate, file: CertificateFile, tr: Tr): string {
  if (c.status === "visible")
    return !file.ignored.has(c.key) && file.leave.has(c.type)
      ? tr("Left readable by the profile")
      : tr("Left readable by a person");
  if (c.mentions.some((m) => m.detector === "manual" || m.detector === "user"))
    return tr("Added by a person");
  return c.status === "masked"
    ? tr("Confirmed by a person")
    : tr("Masked without individual review");
}

function fileSection(file: CertificateFile, config: MaskConfig, tr: Tr): string {
  const boxed = file.kind === "pdf" || file.kind === "image";
  const rows = file.candidates.map((c, i) => {
    const [first] = c.mentions;
    const how =
      c.status === "visible"
        ? tr("Readable")
        : boxed
          ? tr("Black box")
          : tr(HOW[config[c.type].kind]);
    const partly = c.exposed > 0 ? ` ${tr("({0} mention(s) left readable)", c.exposed)}` : "";
    return `<tr><td>${String(i + 1)}</td><td>${html(tr(TYPE_LABEL[c.type]))}</td><td>${String(c.mentions.length)}</td><td>${c.pages.join(", ")}</td><td>${html(first ? tr(explainSpan(first).detail) : "")}</td><td>${html(how + partly)}</td><td>${html(decidedBy(c, file, tr))}</td></tr>`;
  });
  const totals = new Map<EntityType, [number, number]>();
  for (const c of file.candidates) {
    const t = totals.get(c.type) ?? [0, 0];
    t[c.status === "visible" ? 1 : 0]++;
    totals.set(c.type, t);
  }
  const head = (names: readonly string[]): string =>
    `<thead><tr>${names.map((n) => `<th scope="col">${html(tr(n))}</th>`).join("")}</tr></thead>`;
  return `<section>
<h2>${html(file.name)}</h2>
<p class="${file.verification.ok ? "ok" : "bad"}">${html(tr(file.verification.message))}</p>
<dl>
<dt>${html(tr("SHA-256 of the original file"))}</dt><dd><code>${file.sourceSha256}</code></dd>
<dt>${html(tr("SHA-256 of the redacted file"))}</dt><dd><code>${file.outputSha256}</code></dd>
</dl>
<table>${head(["Type", "Values hidden", "Values left readable"])}<tbody>${[...totals]
    .map(
      ([type, [masked, visible]]) =>
        `<tr><td>${html(tr(TYPE_LABEL[type]))}</td><td>${String(masked)}</td><td>${String(visible)}</td></tr>`,
    )
    .join("")}</tbody></table>
<table class="detail">${head(["No.", "Type", "Mentions", "Pages", "Why it was found", "Result", "Decision"])}<tbody>${rows.join("")}</tbody></table>
${file.notices.length > 0 ? `<ul>${file.notices.map((n) => `<li>${html(tr(n))}</li>`).join("")}</ul>` : ""}
</section>`;
}

const STYLE = `body{font:14px/1.5 system-ui,sans-serif;color:#16202e;max-width:60rem;margin:2rem auto;padding:0 1rem}
h1{font-size:1.6rem}h2{font-size:1.15rem;margin-top:2.5rem;border-top:1px solid #cbd5e1;padding-top:1rem;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%;margin:1rem 0}th,td{border:1px solid #cbd5e1;padding:.3rem .5rem;text-align:left;vertical-align:top}
th{background:#f1f5f9}.detail{font-size:12px}code{overflow-wrap:anywhere}dt{font-weight:600}dd{margin:0 0 .5rem}
.ok{color:#166534}.bad{color:#b91c1c;font-weight:600}@media print{body{margin:0;max-width:none}tr{break-inside:avoid}}`;

export function buildCertificate(input: CertificateInput, lang: "en" | "es", tr: Tr): string {
  const { files, versions } = input;
  const when = input.now ?? new Date();
  const layers = [
    tr("rules {0}", versions.rules),
    ...(versions.model ? [tr("language model {0}", versions.model)] : []),
    ...(versions.extended ? [tr("extended model {0}", versions.extended)] : []),
  ].join(", ");
  const notes = [
    "Made by the program on the user's computer. It is a record of the process, not a legal certification or a guarantee of anonymity.",
    "Automatic detection misses things. This lists what was found and decided, not what may be missing.",
    "It holds no original value. The hash of the original file proves which file was used and does not reveal it.",
  ];
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${html(tr("Redaction certificate"))}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${html(tr("Redaction certificate"))}</h1>
<dl>
<dt>${html(tr("Date"))}</dt><dd>${html(when.toISOString().replace("T", " ").slice(0, 16))} UTC</dd>
<dt>${html(tr("Program"))}</dt><dd>PII Lens ${html(versions.app)}: ${html(layers)}</dd>
<dt>${html(tr("Profile"))}</dt><dd>${html(tr(input.profile))}</dd>
<dt>${html(tr("Files"))}</dt><dd>${String(files.length)}</dd>
</dl>
<ul>${notes.map((n) => `<li>${html(tr(n))}</li>`).join("")}</ul>
${files.map((f) => fileSection(f, input.config, tr)).join("\n")}
</body>
</html>
`;
}
