// @vitest-environment node
import { describe, expect, it } from "vitest";
import { env } from "@huggingface/transformers";
import { detectEntities, type NerBackend } from "./engine";
import { loadTransformersBackend } from "./transformers-backend";

/**
 * Runs the real model. Skipped unless PII_LENS_MODEL_TESTS=1 because the first
 * run downloads about 135 MB. PII_LENS_MODEL_CACHE selects the cache directory.
 */
const enabled = process.env.PII_LENS_MODEL_TESTS === "1";

describe.skipIf(!enabled)("real NER model", () => {
  let backend: NerBackend;

  it("loads", async () => {
    const cacheDir = process.env.PII_LENS_MODEL_CACHE;
    if (cacheDir) env.cacheDir = cacheDir;
    backend = await loadTransformersBackend({ device: "cpu" });
    expect(backend.labels).toContain("B-PER");
  }, 600_000);

  const cases: [string, string, string][] = [
    ["en", "My name is Sarah Johnson and I work at Microsoft in Seattle.", "Sarah Johnson"],
    ["es", "Me llamo Carmen Ortega y trabajo en Telefónica en Madrid.", "Carmen Ortega"],
    ["de", "Mein Name ist Hans Müller, ich arbeite bei Siemens in München.", "Hans Müller"],
    ["fr", "Je m'appelle Pierre Dubois et j'habite à Lyon.", "Pierre Dubois"],
  ];

  for (const [lang, text, person] of cases) {
    it(`finds a person in ${lang} with exact offsets`, async () => {
      const spans = await detectEntities(text, backend);
      const found = spans.map((s) => [s.type, text.slice(s.start, s.end)]);
      console.log(lang, JSON.stringify(found));
      expect(found).toContainEqual(["PERSON", person]);
    }, 60_000);
  }
});
