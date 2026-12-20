import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * End-to-end tests for the in-browser NER model.
 *
 * They are skipped by default because the model is about 138 MB. Enable with:
 *   PII_LENS_MODEL_FIXTURES=/path/to/dir  serve the pinned files from disk (offline, deterministic)
 *   PII_LENS_E2E_MODEL=live               download from the real hosts (verifies CSP, CORS, redirects)
 *
 * The fixture directory mirrors the repository: config.json, tokenizer.json,
 * tokenizer_config.json and onnx/model_quantized.onnx.
 */
const FIXTURES = process.env.PII_LENS_MODEL_FIXTURES;
const LIVE = process.env.PII_LENS_E2E_MODEL === "live";

/** Browser globals used inside page.evaluate (this project's e2e config has no DOM lib). */
interface BrowserCache {
  keys(): Promise<{ url: string }[]>;
}
declare const caches: {
  has(name: string): Promise<boolean>;
  open(name: string): Promise<BrowserCache>;
};

const REPO = "Xenova/distilbert-base-multilingual-cased-ner-hrl";
const REVISION = "c2a4dbf593c57f47004c5bc2d3770d311aee9c43";
const TEXT =
  "Me llamo Carmen Ortega y trabajo en Telefónica en Madrid. Mi correo es carmen@example.org.";

const ALLOWED_MODEL_HOST = /^(huggingface\.co|[a-z0-9.-]+\.hf\.co)$/;

test.skip(!FIXTURES && !LIVE, "set PII_LENS_MODEL_FIXTURES or PII_LENS_E2E_MODEL=live");
test.setTimeout(300_000);

/**
 * Stand-in for Hugging Face, used in fixture mode. It is a real HTTPS server that
 * Chromium reaches through host-resolver rules, so TLS, CORS and the redirect
 * from huggingface.co to a separate CDN host behave like the real thing. (Playwright's
 * route.fulfill cannot be used: Chromium's DevTools pipe rejects bodies over 100 MB.)
 */
type Tamper = (path: string, body: Buffer<ArrayBuffer>) => Buffer<ArrayBuffer>;
let tamper: Tamper | undefined;

async function startFixtureServer(): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), "pii-lens-e2e-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
    ].concat(["-subj", "/CN=huggingface.co"]),
    { stdio: "ignore" },
  );
  const marker = `/${REPO}/resolve/${REVISION}/`;
  const fixtureDir = FIXTURES ?? "";
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const host = req.headers.host ?? "";
    const path = (req.url ?? "").split("?")[0] ?? "";
    const cors = { "access-control-allow-origin": "*" };
    const isCdn = host.endsWith(".hf.co");
    const hub = path.includes(marker);
    const cdn = /^\/blob\/(.*)$/.exec(path);
    const file = hub ? path.slice(path.indexOf(marker) + marker.length) : (cdn?.[1] ?? "");
    if (!isCdn && hub && file === "onnx/model_quantized.onnx") {
      // Like the real hub: large files redirect to a CDN host.
      res.writeHead(302, { ...cors, location: `https://us.aws.cdn.hf.co/blob/${file}` });
      res.end();
      return;
    }
    if (!fixtureDir) {
      res.writeHead(404, cors).end("not found");
      return;
    }
    try {
      let body = readFileSync(join(fixtureDir, file));
      if (tamper) body = tamper(file, body);
      res.writeHead(200, { ...cors, "content-type": "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404, cors).end("not found");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return typeof address === "object" && address ? address.port : 0;
}

const fixturePort = FIXTURES ? await startFixtureServer() : 0;
if (FIXTURES) {
  test.use({
    ignoreHTTPSErrors: true,
    launchOptions: {
      args: [
        `--host-resolver-rules=MAP huggingface.co 127.0.0.1:${String(fixturePort)}, MAP *.hf.co 127.0.0.1:${String(fixturePort)}`,
      ],
    },
  });
}

test.afterEach(() => {
  tamper = undefined;
});

interface Observed {
  readonly requests: { url: string; method: string; body: string | null }[];
}

function observe(page: Page): Observed {
  const seen: Observed["requests"] = [];
  page.on("request", (req) => {
    if (req.url().startsWith("http"))
      seen.push({ url: req.url(), method: req.method(), body: req.postData() });
  });
  return { requests: seen };
}

async function enableModel(page: Page): Promise<void> {
  await page.getByRole("button", { name: /download and turn on|turn on/i }).click();
  await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible({ timeout: 280_000 });
}

function expectNoLeak(observed: Observed, origin: string): void {
  for (const r of observed.requests) {
    const url = new URL(r.url);
    const modelHost = ALLOWED_MODEL_HOST.test(url.hostname);
    if (url.hostname === "huggingface.co") {
      // Direct file URLs and the hub's own redirect (/api/resolve-cache/...) both carry the revision.
      expect(url.pathname.includes(REVISION), "every request must be for a pinned revision").toBe(
        true,
      );
      expect(url.pathname).not.toContain("/resolve/main/");
    }
    expect(url.origin === origin || modelHost, `unexpected host: ${r.url}`).toBe(true);
    if (modelHost) {
      expect(r.method, r.url).toBe("GET");
      expect(r.body, r.url).toBeNull();
    }
    // The text and the fragments of it must never appear in any request.
    for (const secret of ["Carmen", "Ortega", "carmen@example.org", "Telef"]) {
      expect(decodeURIComponent(r.url), r.url).not.toContain(secret);
      expect(r.body ?? "", r.url).not.toContain(secret);
    }
  }
}

test.describe("in-browser NER model", () => {
  test("is off by default and downloads nothing until the user opts in", async ({
    page,
    baseURL,
  }) => {
    const observed = observe(page);
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Text to analyze").fill(TEXT);
    await expect(page.getByTestId("status")).toContainText("finding");
    const origin = new URL(baseURL ?? "").origin;
    expect(observed.requests.every((r) => new URL(r.url).origin === origin)).toBe(true);
    await expect(page.getByTestId("coverage-notice")).toContainText("Rules layer only");
    // Rules still work; the name is not found yet.
    await expect(page.locator('[data-testid="highlight"][data-type="PERSON"]')).toHaveCount(0);
  });

  test("downloads, verifies, caches, detects names, and leaks nothing", async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? "").origin;
    const observed = observe(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await page.getByLabel("Text to analyze").fill(TEXT);
    await enableModel(page);
    await expect(page.getByTestId("coverage-notice")).toContainText("Rules and language model");

    const person = page.locator('[data-testid="highlight"][data-type="PERSON"]');
    await expect(person).toHaveText("Carmen Ortega", { timeout: 60_000 });
    await expect(page.locator('[data-testid="highlight"][data-type="EMAIL"]')).toHaveText(
      "carmen@example.org",
    );
    await expect(page.getByTestId("masked-output")).not.toContainText("Carmen");
    await expect(page.getByTestId("masked-output")).toContainText("[PERSON_1]");

    const stored = await page.evaluate(async () => {
      const cache = await caches.open("pii-lens-model-v1");
      return (await cache.keys()).map((r) => new URL(r.url).pathname.split("/resolve/")[1]);
    });
    expect(stored.sort()).toEqual(
      [
        `${REVISION}/config.json`,
        `${REVISION}/onnx/model_quantized.onnx`,
        `${REVISION}/tokenizer.json`,
        `${REVISION}/tokenizer_config.json`,
      ].sort(),
    );

    // Typing more text still sends nothing.
    await page.getByLabel("Text to analyze").fill(`${TEXT} Hans Müller wohnt in Berlin.`);
    await expect(page.locator('[data-testid="highlight"][data-type="PERSON"]')).toHaveCount(2, {
      timeout: 60_000,
    });

    expectNoLeak(observed, origin);
    expect(errors).toEqual([]);
  });

  test("a second visit reuses the stored model and does not download again", async ({ page }) => {
    await page.goto("/");
    await enableModel(page);
    await page.reload();

    const observed = observe(page);
    await expect(page.getByTestId("model-panel")).toContainText("already stored in this browser");
    // A model that is already stored and verified turns itself on, with no click and no download.
    await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible({ timeout: 120_000 });
    await page.getByLabel("Text to analyze").fill(TEXT);
    await expect(page.locator('[data-testid="highlight"][data-type="PERSON"]')).toHaveText(
      "Carmen Ortega",
      { timeout: 60_000 },
    );
    const modelRequests = observed.requests.filter((r) =>
      ALLOWED_MODEL_HOST.test(new URL(r.url).hostname),
    );
    expect(modelRequests).toEqual([]);
  });

  test("finds a name typed in lowercase, even as a short phrase", async ({ page }) => {
    await page.goto("/");
    await enableModel(page);
    for (const text of ["maria sanchez", "me llamo maria sanchez y vivo aqui"]) {
      await page.getByLabel("Text to analyze").fill(text);
      await expect(
        page.locator('[data-testid="highlight"][data-type="PERSON"]').first(),
      ).toContainText("maria sanchez", { timeout: 60_000 });
      await expect(page.getByTestId("masked-output")).not.toContainText("maria sanchez");
    }
  });

  test("delete stored model removes the files", async ({ page }) => {
    await page.goto("/");
    await enableModel(page);
    await page.getByRole("button", { name: "Delete stored model" }).click();
    await expect(page.getByRole("button", { name: /download and turn on/i })).toBeVisible();
    expect(await page.evaluate(() => caches.has("pii-lens-model-v1"))).toBe(false);
  });

  test("a tampered file is refused, never cached, and never used", async ({ page }) => {
    test.skip(!FIXTURES, "needs fixture mode to tamper with a response");
    tamper = (path, body) =>
      path === "tokenizer.json" ? Buffer.concat([body, Buffer.from(" ")]) : body;
    await page.goto("/");
    await page.getByRole("button", { name: /download and turn on/i }).click();
    const error = page.getByTestId("model-error");
    await expect(error).toBeVisible({ timeout: 280_000 });
    await expect(error).toContainText("did not match their expected checksums");
    await expect(error).toContainText("tokenizer.json");

    await page.getByLabel("Text to analyze").fill(TEXT);
    await expect(page.locator('[data-testid="highlight"][data-type="PERSON"]')).toHaveCount(0);
    await expect(page.getByTestId("coverage-notice")).toContainText("Rules layer only");

    const cachedTokenizer = await page.evaluate(async () => {
      if (!(await caches.has("pii-lens-model-v1"))) return false;
      const cache = await caches.open("pii-lens-model-v1");
      return (await cache.keys()).some((r) => r.url.endsWith("/tokenizer.json"));
    });
    expect(cachedTokenizer).toBe(false);
  });
});
