import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test.describe("manual review and audit export", () => {
  test("ignore, substitute and export an audit that contains no original value", async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    await page.goto("/");
    await page.getByRole("button", { name: "Load sample" }).click();
    await expect(page.getByTestId("status")).toContainText("findings");

    await expect(page.getByTestId("limits")).toContainText("cannot promise");
    // The masking style, findings and review tools sit in a collapsed section.
    await page.getByTestId("options").locator("summary").click();
    await expect(page.getByTestId("risk-level")).toBeVisible();
    await page.getByLabel("Masking for Email").selectOption("substitute");
    const masked = (await page.getByTestId("masked-output").innerText()).trim();
    expect(masked).not.toContain("maria.example@example.org");
    expect(masked).toMatch(/@example\.org/);

    await page
      .getByRole("button", { name: /^Ignore/ })
      .first()
      .click();
    await expect(
      page.locator('[data-testid="finding"][data-status="rejected"]').first(),
    ).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /export audit/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("pii-lens-audit.json");
    const path = await download.path();
    const json = readFileSync(path, "utf8");
    const report = JSON.parse(json) as { schema: string; summary: { ignoredByUser: number } };
    expect(report.schema).toBe("pii-lens.audit.v1");
    expect(report.summary.ignoredByUser).toBeGreaterThan(0);
    for (const secret of ["maria.example", "Maria Example", "ES91", "4111"]) {
      expect(json).not.toContain(secret);
    }
    expect(requests.every((u) => new URL(u).origin === "http://localhost:4173")).toBe(true);
  });
});
