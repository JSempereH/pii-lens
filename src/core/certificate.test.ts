import { buildCandidates } from "./candidates";
import { buildCertificate } from "./certificate";
import { DEFAULT_MASK_CONFIG } from "./mask/config";
import { analyseText, rulesForDocument } from "./pipeline";
import { applyReview, reviewKey } from "./review";
import { translate } from "../i18n";

// Not the sample of the app: one of its dates is also the example in the explanation of a rule.
const TEXT =
  "Correo ana.ruiz@example.org, tel. 612 345 678, DNI 12345678Z, vive en calle Real, 12 desde el 3 de junio de 1987.";

describe("certificate", () => {
  it.each(["en", "es"] as const)("says what was done in %s and holds no value", async (lang) => {
    const spans = await analyseText(TEXT, rulesForDocument(undefined, false), []);
    const [first] = spans;
    if (!first) throw new Error("no findings");
    const ignored = new Set([reviewKey(TEXT, first)]);
    const page = buildCertificate(
      {
        files: [
          {
            name: 'a<b>".pdf',
            kind: "pdf",
            sourceSha256: "aa11",
            outputSha256: "bb22",
            candidates: buildCandidates(TEXT, applyReview(TEXT, spans, ignored), new Set()),
            ignored,
            leave: new Set(),
            verification: {
              ok: true,
              message: "Verified: no masked value appears in the output text.",
            },
            notices: [],
          },
        ],
        config: DEFAULT_MASK_CONFIG,
        profile: "Publish",
        versions: { app: "9.9.9", rules: "1.2.3" },
        now: new Date("2026-01-01T10:20:00Z"),
      },
      lang,
      (m, ...p) => translate(lang, m, ...p),
    );
    for (const s of spans) expect(page).not.toContain(TEXT.slice(s.start, s.end));
    expect(page).toContain("aa11");
    expect(page).toContain("2026-01-01 10:20 UTC");
    expect(page).not.toContain("a<b>");
    expect(page).not.toMatch(/<script/i);
    expect(page).toContain(
      lang === "es" ? "Dejado legible por una persona" : "Left readable by a person",
    );
    expect(page).toContain(lang === "es" ? "Certificado de tachado" : "Redaction certificate");
  });
});
