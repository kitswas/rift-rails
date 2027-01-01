import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

type VoyageState = {
  flux: number;
  fuel: number;
  rep: number;
  engineTier: number;
  modules: string[];
  carriages: string[];
  mission: unknown;
};

type DebugWindow = Window & {
  __rift?: {
    voyage: { state: VoyageState };
    engine: { updateUI(): void };
  };
};

const BASE = "Conductor's Carriage";

async function departNormal(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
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

async function openCarriages(page: Page, patch: Partial<VoyageState>): Promise<void> {
  await departNormal(page);
  await setVoyage(page, {
    flux: 500,
    fuel: 20,
    rep: 5,
    engineTier: 1,
    modules: [],
    carriages: [BASE],
    mission: null,
    ...patch,
  });
  await page.locator("#btn-explore").click();
  await page.locator('[data-act-id="hub_yard"]').click();
  await page.locator('[data-act-id="hub_yard_carriage"]').click();
  await expect(page.locator('[data-yard-id="cargo"]')).toBeVisible();
}

test.describe("Multi-carriage outfitting", () => {
  test("shows installed gear as outfit slips with capacities and mounted slots", async ({
    page,
  }) => {
    await departNormal(page);
    await setVoyage(page, {
      engineTier: 3,
      modules: ["Exoplating", "Astrolabe", "Dimensional Map"],
      carriages: [BASE, "Greenhouse", "Passenger Carriage", "Cargo Carrier"],
    });
    await expect(page.locator("#equip-module-count")).toHaveText("3 / 7 mounts");
    await expect(page.locator("#equip-module .outfit-chip")).toHaveText([
      "Exoplating",
      "Astrolabe",
      "Dimensional Map",
    ]);
    await expect(page.locator("#equip-carriage-count")).toHaveText("4 / 4 slots");
    await expect(page.locator("#equip-carriage .outfit-row")).toHaveText([
      "Conductor's Carriage 1 mount",
      "Greenhouse 1 mount",
      "Passenger Carriage 2 mounts",
      "Cargo Carrier 3 mounts",
    ]);

    const desktop = await page.evaluate(() => {
      const card = document.querySelector<HTMLElement>(".outfit-card")!;
      const manifest = document.querySelector<HTMLElement>(".outfit-manifest")!;
      const style = getComputedStyle(card);
      return {
        display: style.display,
        flexDirection: style.flexDirection,
        width: card.offsetWidth,
        manifestWidth: manifest.clientWidth,
        background: style.backgroundColor,
        borderTopWidth: style.borderTopWidth,
        boxShadow: style.boxShadow,
        textAlign: style.textAlign,
        overflow: card.scrollWidth - card.clientWidth,
        manifestOverflow: manifest.scrollWidth - manifest.clientWidth,
      };
    });
    expect(desktop).toMatchObject({
      display: "flex",
      flexDirection: "column",
      width: desktop.manifestWidth,
      background: "rgb(239, 228, 200)",
      borderTopWidth: "1px",
      textAlign: "left",
      overflow: 0,
      manifestOverflow: 0,
    });
    expect(desktop.boxShadow).not.toBe("none");
    expect(desktop.manifestOverflow).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await page.evaluate(() => {
      const card = document.querySelector<HTMLElement>(".outfit-card")!;
      const manifest = document.querySelector<HTMLElement>(".outfit-manifest")!;
      return {
        display: getComputedStyle(card).display,
        width: card.offsetWidth,
        manifestWidth: manifest.clientWidth,
        overflow: card.scrollWidth - card.clientWidth,
        manifestOverflow: manifest.scrollWidth - manifest.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(mobile).toMatchObject({
      display: "flex",
      width: mobile.manifestWidth,
      overflow: 0,
      pageOverflow: 0,
    });
    expect(mobile.manifestOverflow).toBeLessThanOrEqual(1);
    await expect(page.locator("#equip-carriage .outfit-row")).toHaveCount(4);
  });

  test("cancelling a carriage replacement charges nothing and changes nothing", async ({
    page,
  }) => {
    await openCarriages(page, {
      engineTier: 1,
      carriages: [BASE, "Greenhouse"],
      modules: ["Exoplating"],
    });
    await expect(page.locator('[data-yard-id="conductor"]')).toHaveCount(0);
    await page.locator('[data-yard-id="cargo"]').click();

    const dialog = page.locator("#outfit-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#outfit-dialog-title")).toHaveText(
      "Install Cargo Carrier: choose a carriage to remove",
    );
    await expect(dialog.locator("#outfit-choices button")).toHaveText(["Greenhouse"]);
    // Safe default focus: Cancel owns initial focus, not the destructive choice.
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("outfit-cancel");
    await expect(page.locator("#outfit-cancel")).toHaveText("Cancel");
    expect(
      await dialog.evaluate((node) => {
        const dialogStyle = getComputedStyle(node);
        const backdropStyle = getComputedStyle(node, "::backdrop");
        return {
          dialogOverscroll: dialogStyle.overscrollBehavior,
          backdropOverflow: backdropStyle.overflow,
          backdropOverscroll: backdropStyle.overscrollBehavior,
        };
      }),
    ).toEqual({
      dialogOverscroll: "contain",
      backdropOverflow: "hidden",
      backdropOverscroll: "contain",
    });

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-yard-id"))).toBe(
      "cargo",
    );
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.flux)).toBe(500);
    expect(
      await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.carriages),
    ).toEqual([BASE, "Greenhouse"]);

    await page.locator('[data-yard-id="cargo"]').click();
    await expect(page.locator("#outfit-cancel")).toBeFocused();
    await page.locator("#outfit-cancel").click();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-yard-id"))).toBe(
      "cargo",
    );
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.flux)).toBe(500);

    // Confirming installs Cargo Carrier and removes Greenhouse.
    await page.locator('[data-yard-id="cargo"]').click();
    await dialog.locator("#outfit-choices button", { hasText: "Greenhouse" }).click();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.flux)).toBe(468);
    expect(
      await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.carriages),
    ).toEqual([BASE, "Cargo Carrier"]);
    await expect(page.locator("#equip-module-count")).toHaveText("1 / 4 mounts");
    await expect(page.locator("#equip-carriage-count")).toHaveText("2 / 2 slots");
    await expect(page.locator("#equip-carriage .outfit-row")).toHaveText([
      "Conductor's Carriage 1 mount",
      "Cargo Carrier 3 mounts",
    ]);
    await expect(page.locator("#story-log")).toContainText("Installed: Cargo Carrier.");
    await expect(page.locator("#story-log")).toContainText("Removed: Greenhouse.");
  });

  test("cascades carriage replacement into a module overflow picker with cancel", async ({
    page,
  }) => {
    await openCarriages(page, {
      engineTier: 1,
      carriages: [BASE, "Cargo Carrier"],
      modules: ["Exoplating", "Astrolabe", "Dimensional Map"],
    });
    await page.locator('[data-yard-id="green"]').click();
    const dialog = page.locator("#outfit-dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator("#outfit-choices button", { hasText: "Cargo Carrier" }).click();
    await expect(dialog.locator("#outfit-dialog-title")).toHaveText(
      "Module capacity exceeded: choose a module to remove (Greenhouse)",
    );
    await expect(dialog.locator("#outfit-choices button")).toHaveText([
      "Exoplating",
      "Astrolabe",
      "Dimensional Map",
    ]);
    // Cancel on the second step aborts the whole purchase: no Flux, no swap.
    await page.locator("#outfit-cancel").click();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.flux)).toBe(500);
    expect(
      await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.carriages),
    ).toEqual([BASE, "Cargo Carrier"]);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.modules)).toEqual(
      ["Exoplating", "Astrolabe", "Dimensional Map"],
    );

    // Repeat and confirm both picks.
    await page.locator('[data-yard-id="green"]').click();
    await dialog.locator("#outfit-choices button", { hasText: "Cargo Carrier" }).click();
    await dialog.locator("#outfit-choices button", { hasText: "Dimensional Map" }).click();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.flux)).toBe(464);
    expect(
      await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.carriages),
    ).toEqual([BASE, "Greenhouse"]);
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.state.modules)).toEqual(
      ["Exoplating", "Astrolabe"],
    );
    await expect(page.locator("#story-log")).toContainText("Installed: Greenhouse.");
    await expect(page.locator("#story-log")).toContainText("Removed: Cargo Carrier.");
    await expect(page.locator("#story-log")).toContainText("Removed: Dimensional Map.");
  });

  test("tier 0 full carriage rack is unavailable and explains slots full", async ({ page }) => {
    await openCarriages(page, { engineTier: 0, carriages: [BASE] });
    const cargo = page.locator('[data-yard-id="cargo"]');
    await expect(cargo).toBeDisabled();
    await expect(cargo).toContainText("Slots full");
  });

  test("active VIP Escort locks Passenger Carriage out of the swap picker", async ({ page }) => {
    await openCarriages(page, {
      engineTier: 2,
      carriages: [BASE, "Passenger Carriage", "Greenhouse"],
      modules: ["Exoplating"],
      mission: {
        id: "vip_escort",
        label: "VIP Escort Contract",
        steps: ["res"],
        index: 0,
        rewardFlux: 4,
        rewardRep: 1,
      },
    });
    await page.locator('[data-yard-id="cargo"]').click();
    const dialog = page.locator("#outfit-dialog");
    await expect(dialog.locator("#outfit-choices button")).toHaveText(["Greenhouse"]);
    await expect(
      dialog.locator("#outfit-choices button", { hasText: "Passenger Carriage" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("mission board shows the VIP Escort carriage requirement and unlocks with it", async ({
    page,
  }) => {
    await departNormal(page);
    await setVoyage(page, {
      flux: 100,
      fuel: 20,
      rep: 5,
      engineTier: 1,
      modules: [],
      carriages: [BASE],
      mission: null,
    });
    await page.locator("#btn-explore").click();
    await page.locator('[data-act-id="hub_mission"]').click();
    const vip = page.locator('[data-mission-id="vip_escort"]');
    await expect(vip).toBeVisible();
    await expect(vip).toBeDisabled();
    await expect(vip).toContainText("Locked");
    await expect(vip).toContainText("Requires");
    await expect(vip).toContainText("Passenger Carriage");

    await setVoyage(page, { carriages: [BASE, "Passenger Carriage"] });
    await expect(vip).toBeEnabled();
    await expect(vip).not.toContainText("Locked");
  });
});
