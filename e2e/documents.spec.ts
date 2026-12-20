import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { expect, test } from "@playwright/test";
import { buildDocx, FIXTURE_SECRETS } from "../src/core/docx/fixture";
import { buildTextPdf } from "../src/core/pdf/fixture";

test.setTimeout(120_000);

const dir = mkdtempSync(join(tmpdir(), "pii-lens-docs-"));

test.describe("documents in the production build", () => {
  test("redacts a docx and the downloaded file contains no original value anywhere", async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    const path = join(dir, "letter.docx");
    writeFileSync(path, buildDocx());

    await page.goto("/");
    await page.getByLabel("Open a file").setInputFiles(path);
    await expect(page.getByTestId("document-panel")).toContainText("letter.docx");
    await expect(page.getByTestId("masked-output")).toContainText("[EMAIL_1]");
    await page.getByRole("button", { name: /redact as \.docx/i }).click();
    await expect(page.getByTestId("redaction-result")).toContainText("Verified");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /download letter\.redacted\.docx/i }).click(),
    ]);
    const files = unzipSync(new Uint8Array(readFileSync(await download.path())));
    const all = Object.values(files)
      .map((b) => strFromU8(b))
      .join("\n");
    for (const secret of Object.values(FIXTURE_SECRETS)) expect(all).not.toContain(secret);
    expect(files["docProps/thumbnail.jpeg"]).toBeUndefined();
    expect(requests.every((u) => new URL(u).origin === "http://localhost:4173")).toBe(true);
  });

  test("redacts a pdf into an image-only file with black boxes and no text layer", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    const path = join(dir, "contract.pdf");
    writeFileSync(
      path,
      buildTextPdf([
        ["Contact maria.example@example.org today", "IBAN ES91 2100 0418 4502 0005 1332"],
        ["Second page +34 612 345 678"],
      ]),
    );

    await page.goto("/");
    await page.getByLabel("Open a file").setInputFiles(path);
    await expect(page.getByTestId("document-panel")).toContainText("contract.pdf", {
      timeout: 60_000,
    });
    await expect(page.getByTestId("original")).toContainText("maria.example@example.org");
    await expect(page.getByTestId("document-panel")).toContainText(/rebuilt as page images/);
    await page.getByRole("button", { name: /redact as \.pdf/i }).click();
    await expect(page.getByTestId("redaction-result")).toContainText("Verified", {
      timeout: 90_000,
    });
    await expect(page.getByTestId("redaction-result")).toContainText(/Covered \d+ area/);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /download contract\.redacted\.pdf/i }).click(),
    ]);
    const bytes = readFileSync(await download.path());
    const raw = bytes.toString("latin1");
    expect(raw.startsWith("%PDF-")).toBe(true);
    expect(raw).not.toMatch(/maria|ES91|Jane Doe|Secret Title|Helvetica/);
    expect((raw.match(/\/Type \/Page /g) ?? []).length).toBe(2);
    expect(errors).toEqual([]);
    expect(requests.every((u) => new URL(u).origin === "http://localhost:4173")).toBe(true);
  });

  test("can keep pages without findings unchanged, and says what that costs", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const path = join(dir, "report.pdf");
    writeFileSync(
      path,
      buildTextPdf([
        ["Contact maria.example@example.org today"],
        ["Nothing personal on this second page"],
        ["Quarterly numbers look fine"],
      ]),
    );
    await page.goto("/");
    await page.getByLabel("Open a file").setInputFiles(path);
    await expect(page.getByTestId("document-panel")).toContainText("report.pdf", {
      timeout: 60_000,
    });
    const keep = page.getByLabel(/keep pages without findings unchanged/i);
    await expect(keep).not.toBeChecked();
    await expect(page.getByTestId("document-panel")).toContainText(/selectable text/);
    await keep.check();
    await page.getByRole("button", { name: /redact as \.pdf/i }).click();
    const result = page.getByTestId("redaction-result");
    await expect(result).toContainText("Verified", { timeout: 90_000 });
    await expect(result).toContainText(/2 page\(s\) are unchanged copies/);
    await expect(result).toContainText(/keep their selectable text/);
    // Only the rebuilt page gets a preview, and it carries the right page number.
    await expect(page.getByAltText("Redacted page 1")).toBeVisible();
    await expect(page.getByAltText("Redacted page 2")).toHaveCount(0);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /download report\.redacted\.pdf/i }).click(),
    ]);
    const raw = readFileSync(await download.path()).toString("latin1");
    expect(raw).not.toMatch(/maria|Jane Doe|Secret Title/);
    expect(raw).toContain("Nothing personal on this second page");
    expect(errors).toEqual([]);
  });
});
