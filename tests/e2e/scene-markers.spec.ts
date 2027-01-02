import { expect, test, type Page } from "@playwright/test";

interface SceneDebugWindow extends Window {
  __rift?: {
    voyage: {
      state: {
        flux: number;
        energy: number;
        hull: number;
        fuel: number;
        rep: number;
        storyProgress: Record<string, unknown>;
      };
      getPhase(): string;
    };
    engine: {
      updateUI(): void;
    };
    storylines?: {
      register(pluginId: string, def: unknown): void;
    };
  };
}

function storyDef(
  id: string,
  title: string,
  start: Record<string, unknown>,
  firstNode: Record<string, unknown>,
  nextNode?: Record<string, unknown>,
) {
  return {
    id,
    title,
    description: `${title} description.`,
    start,
    first: "n1",
    nodes: nextNode
      ? [
          {
            id: "n1",
            actor: "Keeper Halden",
            verb: "inspects",
            target: "the splintered tie",
            outcome: "the rail is freed",
            text: "Keeper Halden inspects the splintered tie.",
            choices: [{ id: "c1", label: "Follow the next lead", next: "n2" }],
            ...firstNode,
          },
          {
            id: "n2",
            actor: "Keeper Halden",
            verb: "repairs",
            target: "the rail line",
            outcome: "the oath is renewed",
            text: "Keeper Halden finishes the repair.",
            choices: [{ id: "c2", label: "File the report", next: null }],
            ...nextNode,
          },
        ]
      : [
          {
            id: "n1",
            actor: "Courier Sable",
            verb: "delivers",
            target: "the marked crate",
            outcome: "the ledger is signed",
            text: "Courier Sable finishes the delivery.",
            choices: [{ id: "c1", label: "Continue", next: null }],
            ...firstNode,
          },
        ],
  };
}

async function startVoyage(page: Page): Promise<void> {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#btn-explore").waitFor({ state: "visible" });
  await page.waitForTimeout(400);
}

async function readyHubEncounter(page: Page): Promise<void> {
  await page.evaluate(() => {
    const app = (window as SceneDebugWindow).__rift;
    if (!app) throw new Error("debug app unavailable");
    app.voyage.state.flux = 20;
    app.voyage.state.energy = 2;
    app.voyage.state.hull = 50;
    app.voyage.state.fuel = 10;
    app.engine.updateUI();
  });
  await page.locator("#btn-explore").click();
  await expect(page.locator('#encounter-choices button[data-act-id="hub_rest"]')).toBeVisible();
}

async function exploreHubAgain(page: Page): Promise<void> {
  await page.waitForFunction(
    () => (window as SceneDebugWindow).__rift?.voyage.getPhase() === "IDLE",
    undefined,
    { timeout: 5000 },
  );
  await page.evaluate(() => {
    const app = (window as SceneDebugWindow).__rift;
    if (!app) throw new Error("debug app unavailable");
    app.voyage.state.energy = 2;
    app.engine.updateUI();
  });
  await expect(page.locator("#btn-explore")).toBeEnabled();
  await page.locator("#btn-explore").click();
}

test("story markers follow a branch from active action to completion", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startVoyage(page);
  await readyHubEncounter(page);

  await page.evaluate(
    ({ hubStory, navStory }) => {
      const app = (window as SceneDebugWindow).__rift;
      if (!app?.storylines) throw new Error("storylines unavailable");
      app.storylines.register("e2e", hubStory);
      app.storylines.register("e2e", navStory);
    },
    {
      hubStory: storyDef(
        "rail-branch",
        "The Keeper's Oath",
        { event: "afterAction", actionId: "hub_rest", success: true },
        {},
        { trigger: { event: "afterAction", actionId: "hub_fuel", success: true } },
      ),
      navStory: storyDef(
        "nav-story",
        "Board Notice",
        {
          event: "afterAction",
          actionId: "hub_mission",
          success: true,
        },
        {},
      ),
    },
  );

  const repair = page.locator('#encounter-choices button[data-act-id="hub_rest"]');
  const fuel = page.locator('#encounter-choices button[data-act-id="hub_fuel"]');
  const board = page.locator('#encounter-choices button[data-act-id="hub_mission"]');
  await expect(page.locator("#encounter-choices .scene-mark")).toHaveCount(1);
  await expect(repair.locator(".action-head > .scene-mark")).toHaveText("!");
  await expect(repair.locator(".action-head > .scene-mark")).toHaveAttribute("aria-hidden", "true");
  await expect(repair.locator(".action-head > .visually-hidden")).toHaveText(" — story scene");
  await expect(repair).toHaveAccessibleName(/Repair Hull.*story scene/);
  await expect(fuel.locator(".scene-mark")).toHaveCount(0);
  await expect(board.locator(".scene-mark")).toHaveCount(0);

  const placement = await repair.evaluate((node) => {
    const mark = node.querySelector<HTMLElement>(".action-head > .scene-mark")!;
    const name = node.querySelector<HTMLElement>(".action-name")!;
    const markerRect = mark.getBoundingClientRect();
    const nameRect = name.getBoundingClientRect();
    const style = getComputedStyle(mark);
    return {
      nextClass: mark.nextElementSibling?.className ?? "",
      cssWidth: style.width,
      cssHeight: style.height,
      centerDiff: Math.abs(
        markerRect.top + markerRect.height / 2 - (nameRect.top + nameRect.height / 2),
      ),
      borderRadius: style.borderRadius,
      background: style.backgroundColor,
      color: style.color,
    };
  });
  expect(placement.nextClass).toBe("action-name");
  expect(placement.cssWidth).toBe("18px");
  expect(placement.cssHeight).toBe("18px");
  expect(placement.centerDiff).toBeLessThan(2);
  expect(placement.borderRadius).toBe("2px");
  expect(placement.background).toBe("rgb(140, 59, 50)");
  expect(placement.color).toBe("rgb(247, 238, 215)");

  await page.screenshot({ path: "artifacts/prototype-proof/scene-markers-wide.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#tab-bridge").click();
  await expect(page.locator("#pane-bridge")).toBeInViewport({ ratio: 0.99 });
  const narrow = await page.evaluate(() => {
    const pane = document.getElementById("pane-bridge")!;
    const choices = document.getElementById("encounter-choices")!;
    return {
      paneScroll: pane.scrollWidth,
      paneClient: pane.clientWidth,
      choicesScroll: choices.scrollWidth,
      choicesClient: choices.clientWidth,
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
    };
  });
  expect(narrow.paneScroll).toBeLessThanOrEqual(narrow.paneClient);
  expect(narrow.choicesScroll).toBeLessThanOrEqual(narrow.choicesClient);
  expect(narrow.docScroll).toBeLessThanOrEqual(narrow.docClient);
  await page.screenshot({ path: "artifacts/prototype-proof/scene-markers-narrow.png" });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator("#tab-bridge").click();
  await expect(page.locator("#pane-bridge")).toBeInViewport({ ratio: 0.99 });

  await repair.click();
  await expect(page.locator("#cutscene-overlay")).toBeVisible();
  await expect(page.locator("#cutscene-btn-a")).toHaveText('[A] "Follow the next lead"');
  await page.locator("#cutscene-btn-a").click();
  await expect(page.locator("#cutscene-overlay")).toBeHidden();

  await exploreHubAgain(page);
  await expect(page.locator('#encounter-choices button[data-act-id="hub_fuel"]')).toBeVisible();
  await expect(page.locator("#encounter-choices .scene-mark")).toHaveCount(1);
  await expect(fuel.locator(".action-head > .scene-mark")).toHaveText("!");
  await expect(fuel.locator(".visually-hidden")).toHaveText(" — story scene");
  await expect(repair.locator(".scene-mark")).toHaveCount(0);
  await expect(board.locator(".scene-mark")).toHaveCount(0);

  await fuel.click();
  await expect(page.locator("#cutscene-overlay")).toBeVisible();
  await expect(page.locator("#cutscene-btn-a")).toHaveText('[A] "File the report"');
  await page.locator("#cutscene-btn-a").click();
  await expect(page.locator("#cutscene-overlay")).toBeHidden();

  await exploreHubAgain(page);
  await expect(page.locator('#encounter-choices button[data-act-id="hub_fuel"]')).toBeVisible();
  await expect(page.locator("#encounter-choices .scene-mark")).toHaveCount(0);
  await expect(repair.locator(".scene-mark")).toHaveCount(0);
  await expect(fuel.locator(".scene-mark")).toHaveCount(0);
});

test("Mission Board marks only available acceptance scenes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startVoyage(page);
  await readyHubEncounter(page);
  await page.locator('#encounter-choices button[data-act-id="hub_mission"]').click();
  const supply = page.locator('#encounter-choices [data-mission-id="supply_delivery"]');
  const route = page.locator('#encounter-choices [data-mission-id="supply_run"]');
  const vip = page.locator('#encounter-choices [data-mission-id="vip_escort"]');
  await expect(supply).toBeVisible();
  await expect(supply).toHaveClass(/shop-entry/);

  await page.evaluate(
    ({ startStory, completeStory }) => {
      const app = (window as SceneDebugWindow).__rift;
      if (!app?.storylines) throw new Error("storylines unavailable");
      app.storylines.register("e2e", startStory);
      app.storylines.register("e2e", completeStory);
    },
    {
      startStory: storyDef(
        "ledger-start",
        "The Glass Ledger",
        { event: "afterMission", missionId: "supply_delivery" },
        {},
      ),
      completeStory: storyDef(
        "route-complete",
        "Route Ledger",
        { event: "afterMissionComplete", missionId: "supply_run" },
        {},
      ),
    },
  );

  await expect(page.locator("#encounter-choices .scene-mark")).toHaveCount(1);
  await expect(supply.locator(".shop-name-row > .scene-mark")).toHaveText("!");
  await expect(supply.locator(".shop-name-row > .scene-mark")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect(supply.locator(".shop-name-row > .visually-hidden")).toHaveText(" — story scene");
  await expect(supply).toHaveAccessibleName(/Supply Delivery.*story scene/);
  await expect(supply.locator(".shop-name")).toHaveText("Supply Delivery");
  await expect(route.locator(".scene-mark")).toHaveCount(0);
  await expect(vip.locator(".scene-mark")).toHaveCount(0);

  const placement = await supply.evaluate((node) => {
    const mark = node.querySelector<HTMLElement>(".shop-name-row > .scene-mark")!;
    const name = node.querySelector<HTMLElement>(".shop-name")!;
    const markerRect = mark.getBoundingClientRect();
    const nameRect = name.getBoundingClientRect();
    return {
      nextClass: mark.nextElementSibling?.className ?? "",
      cssWidth: getComputedStyle(mark).width,
      cssHeight: getComputedStyle(mark).height,
      centerDiff: Math.abs(
        markerRect.top + markerRect.height / 2 - (nameRect.top + nameRect.height / 2),
      ),
    };
  });
  expect(placement.nextClass).toBe("shop-name");
  expect(placement.cssWidth).toBe("18px");
  expect(placement.cssHeight).toBe("18px");
  expect(placement.centerDiff).toBeLessThan(2);
  await page.screenshot({ path: "artifacts/prototype-proof/scene-markers-missions.png" });

  await page.evaluate(() => {
    const app = (window as SceneDebugWindow).__rift;
    if (!app) throw new Error("debug app unavailable");
    app.voyage.state.fuel = 0;
    app.engine.updateUI();
  });
  await expect(supply).toBeDisabled();
  await expect(supply.locator(".scene-mark")).toHaveCount(0);

  await page.evaluate(() => {
    const app = (window as SceneDebugWindow).__rift;
    if (!app) throw new Error("debug app unavailable");
    app.voyage.state.fuel = 10;
    app.engine.updateUI();
  });
  await expect(supply).toBeEnabled();
  await expect(supply.locator(".shop-name-row > .scene-mark")).toHaveText("!");
  await expect(page.locator("#encounter-choices .scene-mark")).toHaveCount(1);
});
