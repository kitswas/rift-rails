import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** Title -> departure manifest -> start a normal voyage (no tutorial plugin). */
async function departNormal(page: Page): Promise<void> {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
}

/** Title screen -> load the standalone tutorial plugin and start its voyage. */
async function startTutorial(page: Page): Promise<void> {
  await page.goto("/?debug");
  await page.locator("#btn-tutorial").click();
}

const tutorialActive = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const app = (window as Window & { __rift?: { host?: { isPluginActive(id: string): boolean } } })
      .__rift;
    return app?.host?.isPluginActive("corvus-tutorial") ?? false;
  });

/** Starting the tutorial over an archived voyage asks to purge it; accept. */
function acceptDialogs(page: Page): void {
  page.on("dialog", (dialog) => void dialog.accept());
}

test.describe("standalone Corvus tutorial", () => {
  test("does not show the mentor for a normal new game", async ({ page }) => {
    await departNormal(page);
    await expect(page.locator("#game-container")).toBeVisible();
    await expect(page.locator("#mentor-panel")).toBeHidden();
    expect(await tutorialActive(page)).toBe(false);
    await expect(page.locator("#btn-explore")).not.toHaveClass(/tutorial-highlight/);
    await expect(page.locator("#btn-explore")).not.toHaveAttribute("inert", "");

    await page.locator("#btn-explore").click();
    await expect(page.locator('[data-act-id="hub_mission"]')).toBeVisible();
    await page.locator('[data-act-id="hub_mission"]').click();
    // The board is unsuppressed outside the tutorial.
    await expect(page.locator('[data-mission-id="supply_run"]')).toBeVisible();
  });

  test("runs the tutorial on Normal even when Hard is stored", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("rift.difficulty", "hard"));
    acceptDialogs(page);
    await startTutorial(page);
    await expect(page.locator("#stat-fuel")).toHaveText("10");
  });

  test("guides the full escort route with off-path controls locked", async ({ page }) => {
    acceptDialogs(page);
    await startTutorial(page);

    await expect(page.locator("#mentor-panel")).toBeVisible();
    await expect(page.locator("#mentor-request")).toContainText("The Crucible needs Fuel");
    await expect(page.locator("#btn-explore")).toHaveClass(/tutorial-highlight/);
    await expect(page.locator("#btn-travel")).toHaveAttribute("inert", "");
    const tabForge = page.locator("#tab-forge");
    if ((await tabForge.count()) > 0) {
      await expect(tabForge).toHaveAttribute("inert", "");
    }

    await page.locator("#btn-explore").click();
    await expect(page.locator('[data-act-id="hub_mission"]')).toBeVisible();
    await page.locator('[data-act-id="hub_mission"]').click();
    // Only Corvus's card is offered while the tutorial runs at waypoint 1.
    await expect(page.locator('[data-mission-id="corvus-tutorial:escort-corvus"]')).toBeVisible();
    await page.locator('[data-mission-id="corvus-tutorial:escort-corvus"]').click();
    await expect(page.locator("#mentor-request")).toContainText(
      "Make the Rift Jump. It costs Fuel, and Energy refills when you land.",
    );

    await page.locator("#btn-travel").click();
    await page.locator("#btn-explore").click();
    await expect(page.locator('[data-act-id="res_siphon"]')).toBeVisible();
    await page.locator('[data-act-id="res_siphon"]').click();

    await page.locator("#btn-travel").click();
    await page.locator("#btn-explore").click();
    await expect(page.locator('[data-act-id="res_siphon"]')).toBeVisible();
    await page.locator('[data-act-id="res_siphon"]').click();

    // Hunt realm: survey before the final jump.
    await page.locator("#btn-travel").click();
    await page.locator("#btn-explore").click();
    await page.locator("#btn-travel").click();

    // The escort pays exactly the 10-Flux Astrolabe price at the Sanctuary.
    await expect(page.locator("#stat-flux")).toHaveText("10");
    await page.locator("#btn-explore").click();
    await expect(page.locator('[data-act-id="hub_yard"]')).toBeVisible();
    await page.locator('[data-act-id="hub_yard"]').click();
    await expect(page.locator('[data-act-id="hub_yard_module"]')).toBeVisible();
    await page.locator('[data-act-id="hub_yard_module"]').click();
    await page.locator('[data-yard-id="astro"]').click();

    await expect(page.locator("#stat-flux")).toHaveText("0");
    await expect(page.locator("#mentor-step")).toContainText("Tutorial complete");
    await expect(page.locator("#btn-travel")).not.toHaveAttribute("inert", "");
  });

  test("offers no skip control: entry is explicit intent", async ({ page }) => {
    acceptDialogs(page);
    await startTutorial(page);
    await expect(page.locator("#mentor-panel")).toBeVisible();
    await expect(page.locator("#mentor-skip")).toHaveCount(0);

    await page.locator("#btn-explore").click();
    await expect(page.locator("#mentor-skip")).toHaveCount(0);
    await expect(page.locator("#mentor-panel")).toBeVisible();
  });

  test("replays the tutorial from the title screen", async ({ page }) => {
    acceptDialogs(page);
    await startTutorial(page);
    await expect(page.locator("#mentor-panel")).toBeVisible();
    await page.locator("#btn-explore").click();

    await page.reload();
    await page.locator("#btn-tutorial").click();
    await expect(page.locator("#mentor-panel")).toBeVisible();
    await expect(page.locator("#mentor-request")).toContainText("The Crucible needs Fuel");
    await expect(page.locator("#mentor-step")).toContainText("Step 1 of 16");
  });

  test("offers Continue as normal or Cancel for an unfinished tutorial", async ({ page }) => {
    acceptDialogs(page);
    await startTutorial(page);
    await expect(page.locator("#mentor-panel")).toBeVisible();
    await page.locator("#btn-explore").click();
    await page.locator('[data-act-id="hub_mission"]').click();
    await page.locator('[data-mission-id="corvus-tutorial:escort-corvus"]').click();

    await page.reload();
    await page.locator("#btn-ignite").click();
    const dialog = page.locator("#tutorial-resume-dialog");
    await expect(dialog).toBeVisible();

    // Cancel keeps the archive and stays on the title screen.
    await page.locator('#tutorial-resume-dialog button[value="cancel"]').click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#start-screen")).toBeVisible();
    await expect(page.locator("#game-container")).toBeHidden();
    await expect(page.locator("#btn-ignite")).toBeFocused();
    expect(await tutorialActive(page)).toBe(false);

    // Continue as normal resumes the voyage without the mentor.
    await page.locator("#btn-ignite").click();
    await expect(dialog).toBeVisible();
    await page.locator('#tutorial-resume-dialog button[value="normal"]').click();
    await expect(page.locator("#game-container")).toBeVisible();
    await expect(page.locator("#mentor-panel")).toBeHidden();
    await expect(page.locator("#story-log")).toContainText("abandoned");

    // The marker is cleared, so the next reload resumes without the dialog.
    await page.reload();
    await page.locator("#btn-ignite").click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#game-container")).toBeVisible();
  });

  test("restarts an unfinished tutorial without a second purge prompt", async ({ page }) => {
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.type());
      void dialog.accept();
    });
    await startTutorial(page);
    await expect(page.locator("#mentor-panel")).toBeVisible();
    await page.locator("#btn-explore").click();

    await page.reload();
    dialogs.length = 0;
    await page.locator("#btn-ignite").click();
    const dialog = page.locator("#tutorial-resume-dialog");
    await expect(dialog).toBeVisible();
    await page.locator('#tutorial-resume-dialog button[value="restart"]').click();

    await expect(page.locator("#mentor-panel")).toBeVisible();
    await expect(page.locator("#mentor-request")).toContainText("The Crucible needs Fuel");
    await expect(page.locator("#mentor-step")).toContainText("Step 1 of 16");
    expect(dialogs.filter((type) => type === "confirm")).toHaveLength(0);
  });

  test("shows the load error and stays on the title screen when the zip fails", async ({
    page,
  }) => {
    await page.route("**/corvus-tutorial.zip", (route) => void route.abort());
    await page.goto("/?debug");
    await page.locator("#btn-tutorial").click();

    const error = page.locator("#start-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText(/\S+/);
    await expect(page.locator("#game-container")).toBeHidden();
    await expect(page.locator("#btn-tutorial")).toBeEnabled();
  });

  test("cancelling the purge confirmation keeps the archived voyage", async ({ page }) => {
    await departNormal(page);
    await expect(page.locator("#game-container")).toBeVisible();
    // Departing alone writes no archive; save explicitly (see landing.spec.ts).
    await page.evaluate(async () => {
      const app = (window as Window & { __rift?: { save?: { saveAsync(): Promise<void> } } })
        .__rift;
      await app?.save?.saveAsync();
    });
    await page.reload();
    await expect(page.locator("#btn-ignite")).toBeVisible();

    page.on("dialog", (dialog) => void dialog.dismiss());
    await page.locator("#btn-tutorial").click();
    await expect(page.locator("#btn-tutorial")).toBeEnabled();
    expect(await tutorialActive(page)).toBe(false);
    await expect(page.locator("#start-screen")).toBeVisible();
    await expect(page.locator("#btn-ignite")).toBeVisible();
  });
});
