import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

type VoyageState = {
  fuel: number;
  hull: number;
  modules: string[];
  carriages: string[];
  mission: unknown;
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

const BASE = "Conductor's Carriage";
const BURNER_TITLE = "Out of fuel? Worry not: chop up your train and feed it to the Burner.";
const PLATING_LABEL = "Scrap Hull Plating (-10% Hull, +4 Fuel)";
const MODULE_LABEL = "Burn Module: Astrolabe (+4 Fuel)";
const CARRIAGE_LABEL = "Burn Carriage: Greenhouse (+12 Fuel)";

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
    modules: ["Astrolabe"],
    carriages: [BASE],
    mission: null,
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
  test("renders one button per offer only when out of fuel", async ({ page }) => {
    await departNormal(page, 1280, 900);

    // With enough fuel for the jump the Burner stays out of the way.
    await setVoyage(page, {
      fuel: 10,
      hull: 20,
      modules: ["Astrolabe"],
      carriages: [BASE],
      mission: null,
    });
    await expect(page.locator("#burner-offers")).toBeHidden();

    await setBurnerReady(page, { carriages: [BASE, "Greenhouse"] });
    const panel = page.locator("#burner-offers");
    await expect(panel).toBeVisible();
    await expect(page.locator("#burner-title")).toHaveText(BURNER_TITLE);

    const plating = page.locator("#btn-burn-plating");
    await expect(plating).toBeVisible();
    await expect(plating).toHaveText(PLATING_LABEL);
    await expect(plating).toHaveAttribute("data-burn-kind", "plating");

    const moduleButton = page.locator('[data-burn-kind="module"][data-burn-item="Astrolabe"]');
    await expect(moduleButton).toBeVisible();
    await expect(moduleButton).toHaveText(MODULE_LABEL);

    const carriageButton = page.locator('[data-burn-kind="carriage"][data-burn-item="Greenhouse"]');
    await expect(carriageButton).toBeVisible();
    await expect(carriageButton).toHaveText(CARRIAGE_LABEL);
    // The protected base carriage is never offered.
    await expect(page.locator(`[data-burn-item="${BASE}"]`)).toHaveCount(0);
    await expect(page.locator("#burner-offers .burner-buttons button")).toHaveCount(3);

    // Fuel exactly equal to the jump cost is enough: no Burner.
    await setVoyage(page, { fuel: 3 });
    await expect(panel).toBeHidden();
  });

  test("clicking feeds updates Hull, Fuel, arrays, focus and the log", async ({ page }) => {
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
    const moduleButton = page.locator('[data-burn-kind="module"][data-burn-item="Astrolabe"]');
    await expect(moduleButton).toBeVisible();
    await moduleButton.click();
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(5);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.modules)).toEqual(
      [],
    );
    await expect(page.locator("#burner-offers")).toBeHidden();
    expect(await activeElementId(page)).toBe("btn-travel");
    await expect(page.locator("#story-log")).toContainText(
      "BURNER: Fed Astrolabe to the Burner for 4 Fuel.",
    );
  });

  test("burning a carriage with orphaned modules asks before mutating", async ({ page }) => {
    await departNormal(page, 1280, 900);
    await setBurnerReady(page, {
      modules: ["Exoplating", "Astrolabe"],
      carriages: [BASE, "Greenhouse"],
    });
    const carriageButton = page.locator('[data-burn-kind="carriage"][data-burn-item="Greenhouse"]');
    await carriageButton.click();

    const dialog = page.locator("#outfit-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#outfit-dialog-title")).toHaveText(
      "Module capacity exceeded: choose a module to remove (Greenhouse)",
    );
    await expect(dialog.locator("#outfit-choices button")).toHaveText(["Exoplating", "Astrolabe"]);
    await expect(page.locator("#outfit-cancel")).toHaveText("Cancel");

    // Escape cancels the whole burn without charging or removing anything.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(
      await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.carriages),
    ).toEqual([BASE, "Greenhouse"]);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.modules)).toEqual(
      ["Exoplating", "Astrolabe"],
    );
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(1);

    // Confirm one module removal; the burn commits and logs both names.
    await carriageButton.click();
    await expect(dialog).toBeVisible();
    await dialog.locator("#outfit-choices button", { hasText: "Exoplating" }).click();
    await expect(dialog).toBeHidden();
    expect(
      await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.carriages),
    ).toEqual([BASE]);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.modules)).toEqual(
      ["Astrolabe"],
    );
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(13);
    await expect(page.locator("#story-log")).toContainText(
      "BURNER: Fed Greenhouse to the Burner for 12 Fuel.",
    );
    await expect(page.locator("#story-log")).toContainText("Removed: Exoplating.");
  });

  test("plating is unavailable when Hull would not survive the scrap", async ({ page }) => {
    await departNormal(page, 1280, 900);

    await setVoyage(page, { fuel: 1, hull: 2, modules: [], carriages: [BASE], mission: null });
    await expect(page.locator("#burner-offers")).toBeHidden();

    await setVoyage(page, { modules: ["Astrolabe"] });
    await expect(page.locator("#burner-offers")).toBeVisible();
    await expect(page.locator("#btn-burn-plating")).toHaveCount(0);
    await expect(page.locator('[data-burn-kind="carriage"]')).toHaveCount(0);
    const moduleButton = page.locator('[data-burn-kind="module"][data-burn-item="Astrolabe"]');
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
        runningAnimations: node.getAnimations().length,
      };
    });
    // Non-motion transitions stay enabled; motion animations do not run.
    expect(motion.transition).toBeGreaterThan(0);
    expect(motion.animation).toBe("none");
    expect(motion.runningAnimations).toBe(0);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
    await page.locator('[data-burn-kind="module"][data-burn-item="Astrolabe"]').focus();
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.fuel)).toBe(5);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.modules)).toEqual(
      [],
    );
  });
});
