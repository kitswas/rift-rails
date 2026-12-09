import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** Title -> departure manifest -> start the voyage with the tutorial chosen. */
async function depart(page: Page, tutorial: boolean): Promise<void> {
  await page.locator("#btn-new-game").click();
  const box = page.locator("#enable-tutorial");
  if (tutorial) await box.check();
  else await box.uncheck();
  await page.locator("#btn-depart").click();
}

const tutorialActive = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const app = (window as Window & { __rift?: { host?: { isPluginActive(id: string): boolean } } })
      .__rift;
    return app?.host?.isPluginActive("corvus-tutorial") ?? false;
  });

test.describe("optional Corvus tutorial", () => {
  test("starts enabled by default and registers its dialogue from the plugin", async ({ page }) => {
    await page.goto("/?debug");
    await page.locator("#btn-new-game").click();
    await expect(page.locator("#enable-tutorial")).toBeChecked();
    await page.locator("#btn-depart").click();

    await expect(page.locator("#cutscene-overlay")).toBeVisible();
    await expect(page.locator("#cutscene-speaker")).toHaveText("MASTER CORVUS // VEILED SCHOLAR");
    await expect(page.locator("#cutscene-body")).toContainText(
      "My business takes me to the Sanctuary",
    );
    expect(await tutorialActive(page)).toBe(true);
    // Click through wp1 beats until the cutscene overlay closes itself;
    // capped so a broken plugin fails the test instead of hanging it.
    for (let beat = 0; beat < 10; beat++) {
      if (!(await page.locator("#cutscene-overlay").isVisible())) break;
      await page.locator("#cutscene-btn-a").click();
    }
    await expect(page.locator("#cutscene-overlay")).toBeHidden();

    // One contextual cue at a time, on a real control, logged once as help.
    await expect(page.locator(".contextual-cue")).toHaveCount(1);
    await expect(page.locator("#btn-explore")).toHaveClass(/contextual-cue/);
    await expect(page.locator("#story-log")).toContainText("SURVEY: Spend Energy");
    await expect(page.locator("#story-log")).not.toContainText("SCOUT: Open Sensors");
    await expect(page.locator("#story-log")).not.toContainText("RIFT JUMP: Spend Fuel");
    await expect(page.locator("#story-log")).not.toContainText("IMPROVE: Spend Flux");
    await expect(page.locator("#story-log")).not.toContainText("INSPECT: Select a HUD stat");

    // Clicking the cued control clears it; the next phase may show one new cue.
    await page.locator("#btn-explore").click();
    await expect(page.locator("#btn-explore")).not.toHaveClass(/contextual-cue/);
    expect(await page.locator(".contextual-cue").count()).toBeLessThanOrEqual(1);

    // Surveying the first hub cues the Mission Board — the way to Corvus's escort.
    await expect(page.locator('[data-act-id="hub_mission"]')).toHaveClass(/contextual-cue/);
    await expect(page.locator("#story-log")).toContainText("MISSION BOARD: Take Corvus's escort");
  });

  test("does not start Corvus dialogue when unchecked for a new game", async ({ page }) => {
    await page.goto("/?debug");
    await depart(page, false);
    await expect(page.locator("#game-container")).toBeVisible();

    expect(await tutorialActive(page)).toBe(false);
    await expect(page.locator("#cutscene-overlay")).toBeHidden();
    await expect(page.locator("#story-log .log-help")).toHaveCount(0);
    await expect(page.locator(".contextual-cue")).toHaveCount(0);
  });

  test("keeps the new-game checkbox choice through a reload", async ({ page }) => {
    page.on("dialog", (dialog) => void dialog.accept());
    await page.goto("/?debug");
    await depart(page, false);
    await page.reload();

    await expect(page.locator("#start-screen")).toBeVisible();
    await page.locator("#btn-new-game").click();
    await expect(page.locator("#enable-tutorial")).not.toBeChecked();
    await page.locator("#btn-depart").click();

    await expect(page.locator("#game-container")).toBeVisible();
    expect(await tutorialActive(page)).toBe(false);
    await expect(page.locator("#cutscene-overlay")).toBeHidden();
    await expect(page.locator("#story-log .log-help")).toHaveCount(0);
  });
});
