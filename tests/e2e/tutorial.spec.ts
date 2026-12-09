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

test.describe("optional Corvus mentor tutorial", () => {
  test("guides survey -> board -> escort acceptance on real controls", async ({ page }) => {
    await page.goto("/?debug");
    await page.locator("#btn-new-game").click();
    await expect(page.locator("#enable-tutorial")).toBeChecked();
    await page.locator("#btn-depart").click();

    await expect(page.locator("#cutscene-overlay")).toBeHidden();
    await expect(page.locator("#mentor-panel")).toBeVisible();
    expect(await tutorialActive(page)).toBe(true);
    await expect(page.locator("#mentor-request")).toContainText("The Crucible needs Fuel");
    await expect(page.locator("#mentor-skip")).toBeVisible();
    await expect(page.locator("#btn-explore")).toHaveClass(/tutorial-highlight/);

    await page.locator("#btn-explore").click();
    await expect(page.locator("#mentor-request")).toContainText("Mission Board");
    await expect(page.locator("#mentor-skip")).toBeHidden();
    await expect(page.locator('[data-act-id="hub_mission"]')).toHaveClass(/tutorial-highlight/);

    await page.locator('[data-act-id="hub_mission"]').click();
    // Only Corvus's card is offered while the tutorial runs at waypoint 1.
    await expect(page.locator('[data-mission-id="corvus-tutorial:escort-corvus"]')).toBeVisible();
    await expect(page.locator('[data-mission-id="supply_run"]')).toBeHidden();
    await expect(page.locator('[data-mission-id="corvus-tutorial:escort-corvus"]')).toHaveClass(
      /tutorial-highlight/,
    );

    await page.locator('[data-mission-id="corvus-tutorial:escort-corvus"]').click();
    await expect(page.locator("#story-log")).toContainText(
      "Mission accepted: Escort Master Corvus",
    );
    await expect(page.locator("#mentor-request")).toContainText("Rift Jump will refill");
  });

  test("skip at the first step hides the mentor for the voyage", async ({ page }) => {
    await page.goto("/?debug");
    await depart(page, true);
    await expect(page.locator("#mentor-panel")).toBeVisible();
    await page.locator("#mentor-skip").click();
    await expect(page.locator("#mentor-panel")).toBeHidden();
    await expect(page.locator("#story-log")).toContainText("Corvus settles into silence");
  });

  test("does not show the mentor when unchecked for a new game", async ({ page }) => {
    await page.goto("/?debug");
    await depart(page, false);
    await expect(page.locator("#game-container")).toBeVisible();

    expect(await tutorialActive(page)).toBe(false);
    await expect(page.locator("#mentor-panel")).toBeHidden();
    await expect(page.locator("#btn-explore")).not.toHaveClass(/tutorial-highlight/);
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
    await expect(page.locator("#mentor-panel")).toBeHidden();
  });
});
