import { expect, test } from "@playwright/test";

test("local archive panel: primary new game, paired export/import", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#enable-tutorial").uncheck();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#tab-settings").click();

  const section = page.locator(".settings-section", {
    has: page.locator("#btn-reset-save"),
  });
  const resetBtn = page.locator("#btn-reset-save");
  await expect(resetBtn).toContainText("New Game");
  await expect(resetBtn.locator("svg")).toHaveCount(1);
  const resetBg = await resetBtn.evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(resetBg).toBe("rgb(140, 59, 50)");

  const exportBox = await page.locator("#btn-export-save").boundingBox();
  const importBox = await page.locator("#btn-import-save").boundingBox();
  expect(exportBox).toBeTruthy();
  expect(importBox).toBeTruthy();
  if (exportBox && importBox) {
    expect(exportBox.y).toBe(importBox.y);
    expect(exportBox.x).toBeLessThan(importBox.x);
    expect(Math.round(exportBox.width)).toBe(Math.round(importBox.width));
  }

  const feedbackDisplay = await page
    .locator("#save-archive-status")
    .evaluate((node) => getComputedStyle(node).display);
  expect(feedbackDisplay).toBe("none");

  await section.screenshot({ path: "artifacts/ui-proof/archive-panel-desktop.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await section.screenshot({ path: "artifacts/ui-proof/archive-panel-mobile.png" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await section.screenshot({
    path: "artifacts/ui-proof/archive-panel-reduced-motion.png",
  });
});
