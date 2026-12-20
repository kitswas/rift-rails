import { expect, test, type Page } from "@playwright/test";

const SLIDERS = ["slider-ambient-vol", "slider-sfx-vol"];

async function openSettings(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#tab-settings").click();
}

async function sliderHeights(page: Page): Promise<number[]> {
  return Promise.all(
    SLIDERS.map((id) =>
      page
        .locator(`#${id}`)
        .evaluate((node) => Math.round((node as HTMLElement).getBoundingClientRect().height)),
    ),
  );
}

test("volume sliders meet the 24px target at desktop, mobile, and reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSettings(page);
  for (const height of await sliderHeights(page)) expect(height).toBeGreaterThanOrEqual(24);

  await page.setViewportSize({ width: 390, height: 844 });
  for (const height of await sliderHeights(page)) expect(height).toBeGreaterThanOrEqual(24);

  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const height of await sliderHeights(page)) expect(height).toBeGreaterThanOrEqual(24);
});
