import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from "@playwright/test";
import {
  HAND_FIXTURES,
  HTML_FIXTURES,
  SCAN_FIXTURES,
  handPdf,
  handSecrets,
  htmlDocument,
  htmlSecrets,
  scanHtml,
  scanPdf,
  scanSecrets,
  type HtmlFixture,
} from "./pdf-visual/fixtures";

/**
 * Visual checks of PDF redaction, on the production build.
 *
 * Each synthetic PDF draws the values to hide in red and other text in blue. The test loads it in
 * the app, exports the redacted PDF, renders original and output with pdf.js in a separate test
 * page and compares them pixel by pixel: no red pixel may survive, and pages without values must
 * not get any box. This is independent of the app's own box geometry.
 *
 * It also writes a gallery to test-results/pdf-visual/index.html (original | output | problems)
 * and attaches the same images to the Playwright report, for a person to look at.
 *
 * PDF_VISUAL_DIR=/some/folder adds every PDF in that folder (your own files). Without colour
 * marking they only get the gallery and the app's own verification. A file that draws its values
 * in pure red and has a sidecar <name>.json ({"secrets": [...]}) gets the pixel assertions too.
 * The files never leave the machine.
 */

test.setTimeout(180_000);

const GALLERY = resolve("test-results/pdf-visual");
const ORACLE = "http://pdf-oracle.test";
const tmp = mkdtempSync(join(tmpdir(), "pii-lens-visual-"));
const here = import.meta.dirname;
const pdfjsBuild = resolve(here, "../node_modules/pdfjs-dist/build");

/** Browser global set by oracle.js. */
interface OraclePage {
  readonly missing?: true;
  readonly width: number;
  readonly height: number;
  readonly sizeBefore: [number, number];
  readonly sizeAfter: [number, number];
  readonly secret: number;
  readonly leaked: number;
  readonly red: number;
  readonly text: number;
  readonly hidden: number;
  readonly boxed: number;
  readonly png: string;
}
interface OracleResult {
  readonly pagesBefore: number;
  readonly pagesAfter: number;
  readonly pages: readonly OraclePage[];
}
declare const pdfOracle: { compare(a: string, b: string): Promise<OracleResult> };

/** Serves the oracle page, pdf.js from node_modules, and the two PDFs, on a made-up origin. */
async function openOracle(context: BrowserContext, files: Map<string, Buffer>): Promise<Page> {
  await context.route(`${ORACLE}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    const body =
      path === ""
        ? Buffer.from(
            '<!doctype html><meta charset="utf-8"><script type="module" src="oracle.js"></script>',
          )
        : path === "oracle.js"
          ? readFileSync(join(here, "pdf-visual/oracle.js"))
          : path.endsWith(".mjs")
            ? readFileSync(join(pdfjsBuild, basename(path)))
            : files.get(path);
    if (!body) {
      await route.fulfill({ status: 404, body: "not found" });
      return;
    }
    const type =
      path === "" ? "text/html" : path.endsWith("js") ? "text/javascript" : "application/pdf";
    await route.fulfill({ status: 200, body, headers: { "content-type": type } });
  });
  const page = await context.newPage();
  await page.goto(`${ORACLE}/`);
  await page.waitForFunction(() => "pdfOracle" in globalThis);
  return page;
}

/** Loads a PDF in the app, checks what was detected, exports it, and returns the output bytes. */
async function redactInApp(
  page: Page,
  path: string,
  secrets: readonly string[],
  testInfo: TestInfo,
): Promise<Buffer> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByLabel("Open a file").setInputFiles(path);
  await expect(page.getByTestId("document-panel")).toContainText(basename(path), {
    timeout: 60_000,
  });
  await expect(page.getByTestId("status")).toHaveText(/^\d+ findings?$/, { timeout: 60_000 });

  // Detection first, so a miss is reported as a miss and not as a geometry problem.
  const squash = (s: string): string => s.replace(/\s+/g, "");
  const original = squash((await page.getByTestId("original").textContent()) ?? "");
  const masked = squash((await page.getByTestId("masked-output").textContent()) ?? "");
  const notRead = secrets.filter((s) => !original.includes(squash(s)));
  const notMasked = secrets.filter(
    (s) => original.includes(squash(s)) && masked.includes(squash(s)),
  );
  expect.soft(notRead, "values the PDF reader did not read as one string").toEqual([]);
  expect.soft(notMasked, "values read but not detected").toEqual([]);

  const review = page.getByTestId("pdf-review");
  if (await review.isVisible()) {
    await expect(page.getByTestId("pdf-page").first()).toBeVisible();
    await testInfo.attach("review view", {
      body: await review.screenshot(),
      contentType: "image/png",
    });
  }

  await page.getByRole("button", { name: /redact as \.pdf/i }).click();
  await expect(page.getByTestId("redaction-result")).toContainText("Verified", {
    timeout: 120_000,
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /download .*\.redacted\.pdf/i }).click(),
  ]);
  expect(errors).toEqual([]);
  return readFileSync(await download.path());
}

interface GalleryEntry {
  readonly name: string;
  readonly description: string;
  readonly pages: readonly {
    file: string;
    secret: number;
    leaked: number;
    red: number;
    text: number;
    hidden: number;
  }[];
}

/** Writes the images of one case and rebuilds the gallery page from every case written so far. */
function writeGallery(entry: GalleryEntry, result: OracleResult): void {
  mkdirSync(GALLERY, { recursive: true });
  result.pages.forEach((p, i) => {
    if (p.missing) return;
    writeFileSync(
      join(GALLERY, entry.pages[i]?.file ?? `${entry.name}-${String(i + 1)}.png`),
      Buffer.from(p.png.split(",")[1] ?? "", "base64"),
    );
  });
  writeFileSync(join(GALLERY, `${entry.name}.json`), JSON.stringify(entry));
  const entries = readdirSync(GALLERY)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(GALLERY, f), "utf8")) as GalleryEntry);
  const pct = (a: number, b: number): string => (b === 0 ? "-" : `${((100 * a) / b).toFixed(1)}%`);
  const rows = entries
    .map(
      (e) =>
        `<section><h2>${e.name}</h2><p>${e.description}</p>${e.pages
          .map(
            (p, i) =>
              `<figure><img src="${p.file}" alt="${e.name} page ${String(i + 1)}" loading="lazy"><figcaption class="${p.leaked > 0 || p.red > 0 ? "bad" : ""}">Page ${String(i + 1)}: value pixels ${String(p.secret)}, left visible ${String(p.leaked)}, red in output ${String(p.red)}; other text hidden by boxes ${pct(p.hidden, p.text)}</figcaption></figure>`,
          )
          .join("")}</section>`,
    )
    .join("\n");
  writeFileSync(
    join(GALLERY, "index.html"),
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>PDF redaction gallery</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;background:#f4f4f4;color:#111}
img{max-width:100%;border:1px solid #bbb;background:#fff}figure{margin:12px 0 28px}
.bad{color:#b00;font-weight:700}h2{margin-bottom:4px}</style>
<h1>PDF redaction gallery</h1>
<p>Each row: the original (values to hide in red, other text in blue), the redacted output, and the
output with problems marked: magenta = part of a value left visible, orange = other text covered by a
box. For your own files (PDF_VISUAL_DIR) without red marking only the first two panels mean anything.</p>
${rows}</html>`,
  );
}

async function check(
  name: string,
  description: string,
  pdf: Buffer,
  secrets: readonly string[] | null,
  page: Page,
  context: BrowserContext,
  testInfo: TestInfo,
): Promise<OracleResult> {
  const path = join(tmp, `${name}.pdf`);
  writeFileSync(path, pdf);
  const output = await redactInApp(page, path, secrets ?? [], testInfo);
  // Keep both files next to the gallery, to open them in a real PDF viewer.
  mkdirSync(GALLERY, { recursive: true });
  writeFileSync(join(GALLERY, `${name}.pdf`), pdf);
  writeFileSync(join(GALLERY, `${name}.redacted.pdf`), output);
  const oracle = await openOracle(
    context,
    new Map([
      ["in.pdf", pdf],
      ["out.pdf", output],
    ]),
  );
  const result = await oracle.evaluate(([a, b]) => pdfOracle.compare(a, b), [
    `${ORACLE}/in.pdf`,
    `${ORACLE}/out.pdf`,
  ] as const);
  await oracle.close();
  const entry: GalleryEntry = {
    name,
    description,
    pages: result.pages.map((p, i) => ({
      file: `${name}-${String(i + 1)}.png`,
      secret: p.secret,
      leaked: p.leaked,
      red: p.red,
      text: p.text,
      hidden: p.hidden,
    })),
  };
  writeGallery(entry, result);
  for (const [i, p] of result.pages.entries()) {
    if (p.missing) continue;
    await testInfo.attach(`page ${String(i + 1)}: original | output | problems`, {
      body: Buffer.from(p.png.split(",")[1] ?? "", "base64"),
      contentType: "image/png",
    });
  }
  expect(result.pagesAfter, "page count").toBe(result.pagesBefore);
  return result;
}

/** The pixel assertions for a colour-marked fixture. */
function expectCovered(result: OracleResult, secrets: readonly string[]): void {
  for (const [i, p] of result.pages.entries()) {
    const label = `page ${String(i + 1)}`;
    expect(p.missing, label).toBeUndefined();
    expect(Math.abs(p.sizeBefore[0] - p.sizeAfter[0]), `${label} width`).toBeLessThanOrEqual(1);
    expect(Math.abs(p.sizeBefore[1] - p.sizeAfter[1]), `${label} height`).toBeLessThanOrEqual(1);
    expect(p.leaked, `${label}: pixels of a value left visible`).toBe(0);
    expect(p.red, `${label}: red pixels in the output`).toBe(0);
    // A page with nothing to hide gets no box at all.
    if (p.secret === 0) expect(p.boxed, `${label}: box drawn on a page with no values`).toBe(0);
    // Boxes over-cover on purpose, but they must not swallow the page.
    if (p.text > 0)
      expect(p.hidden / p.text, `${label}: share of other text hidden`).toBeLessThan(0.5);
  }
  expect(
    result.pages.reduce((n, p) => n + p.secret, 0),
    "the fixture draws values",
  ).toBeGreaterThan(0);
  expect(secrets.length).toBeGreaterThan(0);
}

async function htmlPdf(browser: Browser, fx: HtmlFixture): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    await page.setContent(htmlDocument(fx));
    return await page.pdf({
      format: "A4",
      landscape: fx.landscape === true,
      printBackground: true,
      margin: { top: "0", bottom: "0", left: "0", right: "0" },
    });
  } finally {
    await page.close();
  }
}

test.describe("PDF redaction, checked on the rendered pages", () => {
  for (const fx of HAND_FIXTURES) {
    test(`${fx.name}: ${fx.description}`, async ({ page, context }, testInfo) => {
      const secrets = handSecrets(fx);
      const result = await check(
        fx.name,
        fx.description,
        Buffer.from(handPdf(fx)),
        secrets,
        page,
        context,
        testInfo,
      );
      expectCovered(result, secrets);
    });
  }

  for (const fx of SCAN_FIXTURES) {
    test(`${fx.name}: ${fx.description}`, async ({ page, context, browser }, testInfo) => {
      const scanner = await browser.newPage({ viewport: { width: 1224, height: 1584 } });
      await scanner.setContent(scanHtml(fx));
      const jpeg = await scanner.screenshot({ type: "jpeg", quality: 95 });
      await scanner.close();
      const secrets = scanSecrets(fx);
      const result = await check(
        fx.name,
        fx.description,
        Buffer.from(scanPdf(fx, jpeg)),
        secrets,
        page,
        context,
        testInfo,
      );
      expectCovered(result, secrets);
    });
  }

  for (const fx of HTML_FIXTURES) {
    test(`${fx.name}: ${fx.description}`, async ({ page, context, browser }, testInfo) => {
      test.fail(fx.knownIssue !== undefined, fx.knownIssue);
      const secrets = htmlSecrets(fx);
      const result = await check(
        fx.name,
        fx.description,
        await htmlPdf(browser, fx),
        secrets,
        page,
        context,
        testInfo,
      );
      expectCovered(result, secrets);
    });
  }
});

const own = process.env.PDF_VISUAL_DIR;
test.describe("your own PDFs (PDF_VISUAL_DIR)", () => {
  test.skip(!own, "set PDF_VISUAL_DIR to a folder of PDFs to add them to the gallery");
  const files = own ? readdirSync(own).filter((f) => f.toLowerCase().endsWith(".pdf")) : [];
  for (const file of files) {
    test(file, async ({ page, context }, testInfo) => {
      const name = `own-${file.replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "_")}`;
      // A file that draws its values in pure red and has a sidecar <name>.json
      // ({"secrets": [...]}) gets the same pixel assertions as the built-in cases.
      const sidecar = join(own ?? "", file.replace(/\.pdf$/i, ".json"));
      const secrets = existsSync(sidecar)
        ? (JSON.parse(readFileSync(sidecar, "utf8")) as { secrets: string[] }).secrets
        : null;
      const result = await check(
        name,
        `Your file ${file}`,
        readFileSync(join(own ?? "", file)),
        secrets,
        page,
        context,
        testInfo,
      );
      if (secrets) expectCovered(result, secrets);
    });
  }
});
