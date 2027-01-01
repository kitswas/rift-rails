import { expect, test } from "@playwright/test";

test("clicking an edge tab highlights the clicked tab", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();

  await page.locator("#tab-settings").click();
  await expect(page.locator("#tab-settings")).toHaveClass(/active/);
  await expect(page.locator("#tab-settings")).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#tab-sensors")).not.toHaveClass(/active/);

  await page.locator("#tab-library").click();
  await expect(page.locator("#tab-library")).toHaveClass(/active/);
  await expect(page.locator("#tab-library")).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#tab-forge")).not.toHaveClass(/active/);
});
