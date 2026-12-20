import { expect, test } from "@playwright/test";

const SAMPLE_EMAIL = "maria.example@example.org";

test.describe("production build privacy guarantees", () => {
  test("loads with the CSP meta tag and renders the shell", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Mask it before you share it",
    );
    await expect(page.getByTestId("disclaimer")).toContainText("not a guarantee of anonymization");

    const csp = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute("content");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
  });

  test("makes only same-origin requests while loading", async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? "http://localhost:4173").origin;
    const foreign: string[] = [];
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.protocol.startsWith("http") && url.origin !== origin) foreign.push(req.url());
    });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(foreign).toEqual([]);
  });

  test("CSP blocks outbound requests to other origins", async ({ page }) => {
    await page.goto("/");
    const outcome = await page.evaluate(async () => {
      try {
        await fetch("https://example.com/collect", { method: "POST", body: "probe" });
        return "sent";
      } catch {
        return "blocked";
      }
    });
    expect(outcome).toBe("blocked");
  });

  test("raises no console errors on load", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });

  test("sends no request at all while the user pastes and masks text", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const requests: string[] = [];
    page.on("request", (req) => requests.push(req.url()));

    await page.getByLabel("Text to analyze").fill(`Contact ${SAMPLE_EMAIL} or +34 612 345 678`);
    await expect(page.getByTestId("status")).toHaveText("2 findings");
    await page.getByTestId("options").locator("summary").click();
    await page.getByLabel("Masking for Email").selectOption("redact");
    await page.getByRole("button", { name: "Copy" }).click();
    await page.waitForTimeout(300);

    expect(requests).toEqual([]);
  });
});

test.describe("text workspace", () => {
  test("detects, highlights and masks the synthetic sample", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Load sample" }).click();

    await expect(page.getByTestId("highlight").first()).toBeVisible();
    const marks = await page.getByTestId("highlight").all();
    const types = await Promise.all(marks.map((m) => m.getAttribute("data-type")));
    for (const type of [
      "EMAIL",
      "PHONE",
      "IBAN",
      "CREDIT_CARD",
      "ID_NUMBER",
      "IP",
      "URL",
      "DATE",
      "ADDRESS",
    ]) {
      expect(types).toContain(type);
    }

    const masked = page.getByTestId("masked-output");
    await expect(masked).toContainText("[EMAIL_1]");
    await expect(masked).not.toContainText(SAMPLE_EMAIL);
    await expect(masked).not.toContainText("4111 1111 1111 1111");
  });

  test("downloads the masked text without the original values", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Text to analyze").fill(`Mail ${SAMPLE_EMAIL}`);
    await expect(page.getByTestId("status")).toHaveText("1 finding");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download .txt" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("masked.txt");
    const stream = await download.createReadStream();
    let body = "";
    for await (const chunk of stream) body += String(chunk);
    expect(body).toBe("Mail [EMAIL_1]");
  });

  test("keeps the coverage caveat visible even with zero findings", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Text to analyze").fill("Nothing to see here.");
    await expect(page.getByTestId("status")).toHaveText("0 findings");
    await expect(page.getByTestId("coverage-notice")).toContainText(
      "does not mean the text is free",
    );
  });
});
