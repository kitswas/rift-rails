import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

type VoyageState = {
  fuel: number;
  hull: number;
  module: string;
  carriage: string;
};

type DebugWindow = Window & {
  __rift?: {
    voyage: {
      state: VoyageState;
      getPhase(): string;
    };
    engine: {
      updateUI(): void;
    };
  };
};

const BURNER_TITLE = "Out of fuel? Worry not: chop up your train and feed it to the Burner.";
const PLATING_LABEL = "Scrap Hull Plating (-10% Hull, +4 Fuel)";
const MODULE_LABEL = "Burn Module: Astrolabe (+4 Fuel)";

async function departNormal(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
}

async function setVoyage(page: Page, patch: Partial<VoyageState>): Promise<void> {
  await page.evaluate((values) => {
    const app = (window as DebugWindow).__rift;
    if (!app) throw new Error("debug app missing");
    Object.assign(app.voyage.state, values);
    app.engine.updateUI();
  }, patch);
}

async function setBurnerReady(page: Page, patch: Partial<VoyageState> = {}): Promise<void> {
  await setVoyage(page, {
    fuel: 1,
    hull: 20,
    module: "Astrolabe",
    carriage: "None",
    ...patch,
  });
}

async function activeElementId(page: Page): Promise<string> {
  return page.evaluate(() => document.activeElement?.id ?? "");
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement;
    return Math.max(root.scrollWidth, document.body.scrollWidth) - window.innerWidth;
  });
}

test.describe("Burner", () => {
  test("shows the three feeds and copy only when out of fuel", async ({ page }) => {
    await departNormal(page, 1280, 900);

    // With enough fuel for the jump the Burner stays out of the way.
    await setVoyage(page, { fuel: 10, hull: 20, module: "Astrolabe", carriage: "None" });
    await expect(page.locator("#burner-offers")).toBeHidden();

    await setBurnerReady(page);
    const panel = page.locator("#burner-offers");
    await expect(panel).toBeVisible();
    await expect(page.locator("#burner-title")).toHaveText(BURNER_TITLE);

    const plating = page.locator("#btn-burn-plating");
    await expect(plating).toBeVisible();
    await expect(plating).toHaveText(PLATING_LABEL);

    const moduleButton = page.locator("#btn-burn-module");
    await expect(moduleButton).toBeVisible();
    await expect(moduleButton).toHaveText(MODULE_LABEL);

    await expect(page.locator("#btn-burn-carriage")).toBeHidden();

    // Fuel exactly equal to the jump cost is enough: no Burner.
    await setVoyage(page, { fuel: 3 });
    await expect(panel).toBeHidden();
  });

  test("clicking feeds updates Hull, Fuel, module, focus and the log", async ({ page }) => {
    await departNormal(page, 1280, 900);
    await setBurnerReady(page);

    await expect(page.locator("#stat-fuel")).toHaveText("1");
    await expect(page.locator("#stat-hull")).toHaveText("100%");

    await page.locator("#btn-burn-plating").click();
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(5);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.hull)).toBe(18);
    await expect(page.locator("#stat-fuel")).toHaveText("5");
    await expect(page.locator("#stat-hull")).toHaveText("90%");
    await expect(page.locator("#burner-offers")).toBeHidden();
    // The Burner closed, so focus lands on the now-affordable action.
    expect(await activeElementId(page)).toBe("btn-travel");
    await expect(page.locator("#btn-travel")).toBeEnabled();

    await setBurnerReady(page);
    await expect(page.locator("#btn-burn-module")).toBeVisible();
    await page.locator("#btn-burn-module").click();
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(5);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.module)).toBe(
      "None",
    );
    await expect(page.locator("#btn-burn-module")).toBeHidden();
    await expect(page.locator("#burner-offers")).toBeHidden();
    expect(await activeElementId(page)).toBe("btn-travel");
    await expect(page.locator("#story-log")).toContainText(
      "BURNER: Fed Astrolabe to the Burner for 4 Fuel.",
    );
  });

  test("plating is unavailable when Hull would not survive the scrap", async ({ page }) => {
    await departNormal(page, 1280, 900);

    await setVoyage(page, { fuel: 1, hull: 2, module: "None", carriage: "None" });
    await expect(page.locator("#burner-offers")).toBeHidden();

    await setVoyage(page, { module: "Astrolabe" });
    await expect(page.locator("#burner-offers")).toBeVisible();
    await expect(page.locator("#btn-burn-plating")).toBeHidden();
    await expect(page.locator("#btn-burn-carriage")).toBeHidden();
    const moduleButton = page.locator("#btn-burn-module");
    await expect(moduleButton).toBeVisible();
    await expect(moduleButton).toHaveText(MODULE_LABEL);
  });

  test("fits tablet and phone, works by keyboard, and honors reduced motion", async ({ page }) => {
    await departNormal(page, 1280, 900);

    // Wide / tablet: panel fits, keyboard reaches the feed and Enter triggers it.
    await setBurnerReady(page);
    await expect(page.locator("#burner-offers")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    await expect(page.locator("#btn-travel")).toBeDisabled();
    await page.locator("#btn-explore").focus();
    // Travel is disabled while Fuel is short, so Tab moves straight to the Burner feed.
    await page.keyboard.press("Tab");
    expect(await activeElementId(page)).toBe("btn-burn-plating");
    const focusRing = await page.locator("#btn-burn-plating").evaluate((node) => {
      const style = getComputedStyle(node);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusRing.outlineStyle).not.toBe("none");
    expect(parseFloat(focusRing.outlineWidth)).toBeGreaterThan(0);
    await page.screenshot({ path: "artifacts/prototype-proof/burner-wide.png" });
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(5);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.hull)).toBe(18);

    // Narrow / phone: stack fits without horizontal overflow, keyboard still works.
    await page.setViewportSize({ width: 390, height: 740 });
    await page.locator("#tab-bridge").click();
    await setBurnerReady(page);
    await page.waitForFunction(() => {
      const pane = document.getElementById("pane-bridge")?.getBoundingClientRect();
      return !!pane && pane.left >= -1 && pane.right <= window.innerWidth + 1;
    });
    const panel = page.locator("#burner-offers");
    await expect(panel).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    const box = await panel.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390 + 1);
    await expect(page.locator("#btn-travel")).toBeDisabled();
    await page.locator("#btn-explore").focus();
    await page.keyboard.press("Tab");
    expect(await activeElementId(page)).toBe("btn-burn-plating");
    const narrowRing = await page.locator("#btn-burn-plating").evaluate((node) => {
      const style = getComputedStyle(node);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(narrowRing.outlineStyle).not.toBe("none");
    expect(parseFloat(narrowRing.outlineWidth)).toBeGreaterThan(0);
    await page.screenshot({ path: "artifacts/prototype-proof/burner-narrow.png" });
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(5);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.hull)).toBe(18);

    // Reduced motion: buttons stay still and remain operable.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await setBurnerReady(page);
    await expect(panel).toBeVisible();
    const motion = await page.locator("#btn-burn-plating").evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        transition: parseFloat(style.transitionDuration) || 0,
        animation: style.animationName,
      };
    });
    expect(motion.transition).toBeLessThanOrEqual(0.001);
    expect(motion.animation).toBe("none");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    await page.locator("#btn-burn-module").focus();
    await page.screenshot({ path: "artifacts/prototype-proof/burner-reduced-motion.png" });
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(5);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.module)).toBe(
      "None",
    );
  });
});
