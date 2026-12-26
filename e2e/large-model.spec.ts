import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { WEB_EXTENDED_MODEL } from "../src/core/ner/extended";
import { modelHostsAt, startModelServer } from "./model-server";

/**
 * The larger model in the browser. Skipped by default, because its files are 411 MB. Enable with
 * PII_LENS_LARGE_FIXTURES=/path/to/dir, a copy of the pinned revision (config.json, tokenizer.json,
 * tokenizer_config.json, onnx/model_q8w.onnx and onnx/model_q8w.onnx_data), or with
 * PII_LENS_E2E_LARGE=live, which downloads them from the real hosts.
 */
const FIXTURES = process.env.PII_LENS_LARGE_FIXTURES;
const { repo, revision } = WEB_EXTENDED_MODEL;

test.skip(
  !FIXTURES && process.env.PII_LENS_E2E_LARGE !== "live",
  "set PII_LENS_LARGE_FIXTURES or PII_LENS_E2E_LARGE=live",
);
test.setTimeout(300_000);
if (FIXTURES) test.use(modelHostsAt(await startModelServer(FIXTURES, repo, revision)));

const secrets = ["maria sanchez lopez", "Olmedo Textil"];
const TEXT = `La paciente ${secrets[0] ?? ""} trabaja en ${secrets[1] ?? ""} desde hace años. `;

test("finds what the rules cannot, says how far it is, and sends nothing", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith("http")) requests.push(`${r.method()} ${r.url()} ${r.postData() ?? ""}`);
  });
  await page.goto("/");
  await page.getByLabel("Text to analyze").fill(TEXT);
  const output = page.getByTestId("masked-output");
  await expect(output).toContainText(secrets[0] ?? "");
  await expect(page.getByTestId("names-warning")).toBeVisible();

  const loading = Date.now();
  await page.getByRole("button", { name: /download the larger model \(411 MB\)/i }).click();
  await expect(page.getByRole("button", { name: "Turn off the larger model" })).toBeVisible({
    timeout: 200_000,
  });
  const loaded = Date.now();
  await expect(output).not.toContainText(secrets[0] ?? "", { timeout: 120_000 });
  await expect(output).not.toContainText(secrets[1] ?? "");
  await expect(page.getByTestId("names-warning")).toHaveCount(0);

  // A page of text: it says which part it is on, and nothing can be copied before the end.
  const started = Date.now();
  await page
    .getByLabel("Text to analyze")
    .fill(Array.from({ length: 30 }, (_, i) => `Nota ${String(i)}. ${TEXT}`).join("\n"));
  await expect(page.getByTestId("large-model-progress")).toContainText(/part 2 of \d/i, {
    timeout: 60_000,
  });
  const copy = page.getByRole("button", { name: "Copy", exact: true });
  await expect(copy).toBeDisabled();
  await expect(copy).toBeEnabled({ timeout: 120_000 });
  await expect(output).not.toContainText(secrets[0] ?? "");
  const threads = await page.evaluate("globalThis.crossOriginIsolated");
  console.log(
    `isolated ${String(threads)}, load ${String(loaded - loading)} ms, page ${String(Date.now() - started)} ms`,
  );
  for (const r of requests)
    for (const s of ["sanchez", "Olmedo"]) expect(decodeURIComponent(r)).not.toContain(s);
  expect(requests.filter((r) => r.includes("huggingface.co") && !r.includes(revision))).toEqual([]);

  // Stored, but never turned on by itself.
  await page.reload();
  await expect(page.getByRole("button", { name: "Turn on the larger model" })).toBeVisible();
});

test("gives the entities of the original model", async ({ page }) => {
  const fixture = JSON.parse(readFileSync("desktop/gliner/tests/fixtures/parity.json", "utf8")) as {
    cases: { text: string; spans: { s: number; e: number; label: string }[] }[];
  };
  const example = fixture.cases[0];
  if (!example) throw new Error("empty fixture");
  await page.goto("/");
  await page.getByRole("button", { name: /download the larger model/i }).click();
  await expect(page.getByRole("button", { name: "Turn off the larger model" })).toBeVisible({
    timeout: 200_000,
  });
  await page.getByLabel("Text to analyze").fill(example.text);
  await expect(page.getByRole("button", { name: "Copy", exact: true })).toBeEnabled({
    timeout: 60_000,
  });
  const output = await page.getByTestId("masked-output").innerText();
  for (const s of example.spans.filter((x) => x.label === "person"))
    expect(output).not.toContain(Array.from(example.text).slice(s.s, s.e).join(""));
});
