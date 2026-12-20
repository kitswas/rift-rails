import { expect, test, type Page } from "@playwright/test";

type DebugWindow = Window & {
  __rift?: {
    cutscene: {
      playStory(scene: unknown, onChoice: (choiceIndex: number) => void): void;
    };
  };
  __lastChoice?: number | undefined;
};

async function openStory(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as DebugWindow;
    win.__lastChoice = undefined;
    win.__rift?.cutscene.playStory(
      {
        pluginId: "measure",
        storyId: "measure",
        title: "The Lantern",
        node: {
          id: "signal",
          actor: "Rail Signal",
          verb: "calls",
          target: "the locomotive",
          outcome: "the Conductor chooses",
          text: "A lantern flickers beyond the fog.",
          choices: [
            { id: "answer", label: "Answer", next: null },
            { id: "pass", label: "Pass", next: null },
          ],
        },
      },
      (choiceIndex) => {
        win.__lastChoice = choiceIndex;
      },
    );
  });
  await expect(page.locator("#cutscene-overlay")).toBeVisible();
}

test("cutscene A/B keys choose the labelled option", async ({ page }) => {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();

  await openStory(page);
  await expect(page.locator("#cutscene-btn-a")).toHaveText('[A] "Answer"');
  await expect(page.locator("#cutscene-btn-b")).toHaveText('[B] "Pass"');
  await page.keyboard.press("a");
  await expect(page.locator("#cutscene-overlay")).toBeHidden();
  expect(await page.evaluate(() => (window as DebugWindow).__lastChoice)).toBe(0);

  await openStory(page);
  await page.keyboard.press("B");
  await expect(page.locator("#cutscene-overlay")).toBeHidden();
  expect(await page.evaluate(() => (window as DebugWindow).__lastChoice)).toBe(1);
});
