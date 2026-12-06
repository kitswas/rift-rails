import { expect, test } from "@playwright/test";
// @ts-expect-error - @types/node is not installed in this repo
import { readFileSync } from "node:fs";

test("exports and imports the save archive", async ({ page }) => {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#enable-tutorial").uncheck();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#tab-settings").click();

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#btn-export-save").click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).toBeTruthy();
  const exported = JSON.parse(readFileSync(path as string, "utf8")) as { jumpCount: number };
  expect(exported.jumpCount).toBeGreaterThanOrEqual(1);

  await page.evaluate(() => localStorage.removeItem("rift_rails_auto_save"));
  page.on("dialog", (dialog) => void dialog.accept());
  const chooserPromise = page.waitForEvent("filechooser");
  await page.locator("#btn-import-save").click();
  const chooser = await chooserPromise;
  await chooser.setFiles(path as string);

  // Import writes the archive and reloads into the title screen.
  await expect(page.locator("#btn-ignite")).toBeEnabled({ timeout: 10_000 });
});
