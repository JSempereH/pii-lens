import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { buildTextPdf } from "../src/core/pdf/fixture";

/** Bounding box of an element that must be on screen. */
async function rect(el: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await el.boundingBox();
  if (!box) throw new Error("element has no box");
  return box;
}

const dir = mkdtempSync(join(tmpdir(), "pii-lens-review-"));

async function openFixture(page: Page): Promise<void> {
  const path = join(dir, "review.pdf");
  writeFileSync(
    path,
    buildTextPdf([
      ["Contact maria.example@example.org today", "IBAN ES91 2100 0418 4502 0005 1332"],
    ]),
  );
  await page.goto("/");
  await page.getByLabel("Open a file").setInputFiles(path);
  await expect(page.getByTestId("pdf-review")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("pdf-box").first()).toBeVisible({ timeout: 30_000 });
}

/** The box whose finding is of this type. */
const boxOf = (page: Page, type: string) =>
  page.locator(`[data-testid="pdf-box"][data-type="${type}"]`).first();

test.describe("PDF review view", () => {
  test("shows the boxes over the page and explains a finding when it is clicked", async ({
    page,
  }) => {
    await openFixture(page);
    await expect(page.getByTestId("pdf-box")).toHaveCount(2);
    await boxOf(page, "EMAIL").click();
    await expect(page.getByTestId("pdf-value")).toHaveText("maria.example@example.org");
    await expect(page.getByTestId("pdf-why-source")).toHaveText("Rule email.basic");
    await expect(page.getByTestId("pdf-inspector")).toContainText(/looks like an email address/i);
    await expect(page.getByTestId("pdf-inspector")).toContainText("[EMAIL_1]");
  });

  test("dragging a handle shrinks a box and the hidden text follows", async ({ page }) => {
    await openFixture(page);
    const box = boxOf(page, "IBAN");
    await box.click();
    await expect(page.getByTestId("pdf-value")).toHaveText("ES91 2100 0418 4502 0005 1332");
    const b = await rect(box);
    const handle = box.locator('[data-handle="e"]');
    const h = await rect(handle);
    // Pull the right edge back by about a third of the box: the last words are no longer hidden.
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * 0.62, h.y + h.height / 2, { steps: 8 });
    const live = (await page.getByTestId("pdf-live-text").textContent()) ?? "";
    expect(live.length).toBeGreaterThan(0);
    expect(live.length).toBeLessThan("ES91 2100 0418 4502 0005 1332".length);
    await page.mouse.up();
    const value = (await page.getByTestId("pdf-value").textContent()) ?? "";
    expect("ES91 2100 0418 4502 0005 1332".startsWith(value)).toBe(true);
    expect(value.length).toBeLessThan("ES91 2100 0418 4502 0005 1332".length);
    await expect(page.getByTestId("pdf-why-source")).toHaveText("You changed this box");
    // The text panel and the masked preview follow the new box.
    await expect(page.getByTestId("masked-output")).toContainText(/\[ID_NUMBER_1\]|\[IBAN_1\]/);
    await page.getByRole("button", { name: "Undo my changes" }).click();
    await expect(page.getByTestId("pdf-value")).toHaveText("ES91 2100 0418 4502 0005 1332");
  });

  test("drawing on empty space adds a box that knows the text under it", async ({ page }) => {
    await openFixture(page);
    const pageEl = page.getByTestId("pdf-page").first();
    await pageEl.scrollIntoViewIfNeeded();
    const p = await rect(pageEl);
    const s = p.width / 612;
    // "today" on the first line: x from about 72 + 36 characters... use the word "Contact" instead.
    const x0 = p.x + 70 * s;
    const x1 = p.x + 112 * s;
    const y0 = p.y + (792 - 720 - 14) * s;
    const y1 = p.y + (792 - 720 + 6) * s;
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    await page.mouse.move(x1, y1, { steps: 6 });
    await expect(page.getByTestId("pdf-live-text")).toHaveText("Contact");
    await page.mouse.up();
    await expect(page.getByTestId("pdf-box")).toHaveCount(3);
    await expect(page.getByTestId("pdf-value")).toHaveText("Contact");
    await expect(page.getByTestId("pdf-why-source")).toHaveText("Added by you");
    await expect(page.getByTestId("masked-output")).not.toContainText("Contact");
  });

  test("Delete stops masking the selected box, and it can be masked again", async ({ page }) => {
    await openFixture(page);
    await boxOf(page, "EMAIL").click();
    await page.keyboard.press("Delete");
    await expect(boxOf(page, "EMAIL")).toHaveAttribute("data-status", "rejected");
    await expect(page.getByTestId("masked-output")).toContainText("maria.example@example.org");
    await page.getByRole("button", { name: "Mask again" }).first().click();
    await expect(boxOf(page, "EMAIL")).not.toHaveAttribute("data-status", "rejected");
  });

  test("a box over empty space reports that nothing was hidden", async ({ page }) => {
    await openFixture(page);
    const pageEl = page.getByTestId("pdf-page").first();
    await pageEl.scrollIntoViewIfNeeded();
    const p = await rect(pageEl);
    await page.mouse.move(p.x + 100, p.y + 220);
    await page.mouse.down();
    await page.mouse.move(p.x + 260, p.y + 280, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId("pdf-notice")).toContainText(/no text under that area/i);
    await expect(page.getByTestId("pdf-box")).toHaveCount(2);
  });
});
