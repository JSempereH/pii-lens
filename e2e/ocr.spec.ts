/// <reference lib="dom" />
import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { writeImagePdf } from "../src/core/pdf/writer";

/**
 * OCR end to end, in the production build with the real engine (tesseract.js running in the
 * browser). The "scan" is text drawn on a canvas in the page, so no binary fixture is needed.
 * It proves that the OCR engine, its worker, its WebAssembly core and its language data all load
 * under the CSP from this origin, that findings come out of the text it read, and that nothing is
 * requested from anywhere else.
 */
const LINES = [
  "Contact Maria Example at maria.example@example.org",
  "Phone +34 612 345 678",
  "IBAN ES91 2100 0418 4502 0005 1332",
  "Card 4111 1111 1111 1111 expires 12/2030",
  "Server 192.168.10.24",
];

async function drawScan(page: Page, type: "image/png" | "image/jpeg"): Promise<Buffer> {
  const url = await page.evaluate(
    ([lines, mime]) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1600;
      canvas.height = 700;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no canvas");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#111111";
      ctx.font = "38px 'DejaVu Sans', Arial, Helvetica, sans-serif";
      lines.forEach((l, i) => {
        ctx.fillText(l, 80, 110 + i * 100);
      });
      return canvas.toDataURL(mime, 0.92);
    },
    [LINES, type] as const,
  );
  return Buffer.from(url.split(",")[1] ?? "", "base64");
}

function watchRequests(page: Page): string[] {
  const foreign: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.protocol.startsWith("http") && u.hostname !== "localhost") foreign.push(r.url());
  });
  return foreign;
}

test.describe("OCR", () => {
  test.setTimeout(240_000);

  test("reads a scanned image, finds identifiers, and redacts it with a verified result", async ({
    page,
  }, testInfo) => {
    const foreign = watchRequests(page);
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto("/");
    const png = await drawScan(page, "image/png");

    const started = Date.now();
    await page
      .locator('input[aria-label="Open a file"]')
      .setInputFiles({ name: "scan.png", mimeType: "image/png", buffer: png });
    await expect(page.getByTestId("document-panel")).toContainText("Image: scan.png", {
      timeout: 200_000,
    });
    testInfo.annotations.push({
      type: "ocr",
      description: `first image read in ${String((Date.now() - started) / 1000)} s`,
    });

    // Findings come from the text the OCR produced.
    for (const type of ["EMAIL", "IBAN", "CREDIT_CARD", "IP"]) {
      await expect(
        page.locator(`[data-testid="highlight"][data-type="${type}"]`).first(),
      ).toBeVisible();
    }
    await expect(page.getByTestId("document-panel")).toContainText(/read with OCR/i);

    await page.getByRole("button", { name: /redact as \.png image/i }).click();
    const result = page.getByTestId("redaction-result");
    await expect(result).toBeVisible({ timeout: 200_000 });
    await expect(result.getByRole("status")).toHaveAttribute("data-ok", "true");
    await expect(page.getByTestId("previews").getByRole("img")).toHaveCount(1);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      result.getByRole("button", { name: /download scan\.redacted\.png/i }).click(),
    ]);
    const path = await download.path();
    expect(path).toBeTruthy();

    expect(foreign).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("reads a scanned PDF page (no text layer) and redacts it", async ({ page }) => {
    const foreign = watchRequests(page);
    await page.goto("/");
    const jpeg = await drawScan(page, "image/jpeg");
    // One image-only page, 1600 x 700 px at 200 DPI.
    const pdf = writeImagePdf([
      {
        width: (1600 * 72) / 200,
        height: (700 * 72) / 200,
        jpeg,
        pixelWidth: 1600,
        pixelHeight: 700,
      },
    ]);
    writeFileSync(test.info().outputPath("scan.pdf"), pdf);

    await page
      .locator('input[aria-label="Open a file"]')
      .setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf) });
    await expect(page.getByTestId("document-panel")).toContainText("Scanned page 1 read with OCR", {
      timeout: 200_000,
    });
    for (const type of ["EMAIL", "IBAN", "CREDIT_CARD"]) {
      await expect(
        page.locator(`[data-testid="highlight"][data-type="${type}"]`).first(),
      ).toBeVisible();
    }

    await page.getByRole("button", { name: /redact as \.pdf/i }).click();
    const result = page.getByTestId("redaction-result");
    await expect(result).toBeVisible({ timeout: 200_000 });
    await expect(result.getByRole("status")).toHaveAttribute("data-ok", "true");
    await expect(page.getByTestId("previews").getByRole("img")).toHaveCount(1);
    expect(foreign).toEqual([]);
  });
});
