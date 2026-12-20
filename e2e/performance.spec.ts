import { expect, test } from "@playwright/test";

/**
 * Budgets for a large paste in the production build. They are several times the measured
 * time, so they only catch a real regression (for example drawing every finding again).
 */
const LINE =
  "Contact Ana Ruiz at ana.ruiz@example.org or +34 612 345 678, IBAN ES91 2100 0418 4502 0005 1332, card 4111 1111 1111 1111 on 12/03/2024.\n";

test("a 137,000 character paste is masked and drawn quickly, and says it draws a prefix", async ({
  page,
}) => {
  await page.goto("/");
  const text = LINE.repeat(1000);
  // Typing the text into a 137,000 character textarea costs the browser itself about 1.6 s
  // (measured with a bare textarea), so the budget starts when that is done.
  await page.getByLabel(/text to analyze/i).fill(text);
  const start = Date.now();
  await expect(page.getByTestId("preview-more")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("masked-output")).toContainText("[EMAIL_1]");
  expect(Date.now() - start).toBeLessThan(2500);

  // Drawing is limited, the analysis and the export are not.
  expect(await page.locator("[data-testid=highlight]").count()).toBeLessThan(6000);
  await expect(page.getByTestId("status")).toContainText(/\d/);

  const keyStart = Date.now();
  await page.getByLabel(/text to analyze/i).press("Control+End");
  await page.keyboard.type("x");
  await expect(page.getByTestId("preview-more")).toBeVisible();
  expect(Date.now() - keyStart).toBeLessThan(2500);

  await page.getByRole("button", { name: /show the whole text/i }).click();
  await expect(page.getByTestId("preview-more")).toHaveCount(0);
});

test("the first findings are listed, the rest on request", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /load sample/i }).click();
  await page.getByTestId("options").locator("summary").first().click();
  await expect(page.getByTestId("finding")).toHaveCount(18);
});
