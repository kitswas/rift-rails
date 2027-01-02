import { expect, test, type Page } from "@playwright/test";

interface AbandonDebugWindow extends Window {
  __rift?: {
    voyage: {
      state: {
        flux: number;
        energy: number;
        hull: number;
        fuel: number;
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

async function startVoyage(page: Page): Promise<void> {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#btn-explore").waitFor({ state: "visible" });
  await page.waitForTimeout(400);
}

test("Rift Jump abandons a pending stop-scoped branch and records it in the Library", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startVoyage(page);
  await page.evaluate(() => {
    const app = (window as AbandonDebugWindow).__rift;
    if (!app) throw new Error("debug app unavailable");
    app.voyage.state.flux = 20;
    app.voyage.state.energy = 2;
    app.voyage.state.hull = 50;
    app.voyage.state.fuel = 10;
    app.engine.updateUI();
  });
  await page.locator("#btn-explore").click();
  await expect(page.locator('#encounter-choices button[data-act-id="hub_rest"]')).toBeVisible();

  await page.evaluate(() => {
    const app = (window as AbandonDebugWindow).__rift;
    if (!app?.storylines) throw new Error("storylines unavailable");
    app.storylines.register("e2e", {
      id: "abandon-story",
      title: "The Keeper's Oath",
      description: "Keeper Halden waits for the next repair.",
      start: { event: "afterAction", actionId: "hub_rest", success: true },
      first: "n1",
      nodes: [
        {
          id: "n1",
          actor: "Keeper Halden",
          verb: "inspects",
          target: "the splintered tie",
          outcome: "the rail is freed",
          text: "Keeper Halden inspects the splintered tie.",
          choices: [{ id: "c1", label: "Follow the next lead", next: "n2" }],
        },
        {
          id: "n2",
          actor: "Keeper Halden",
          verb: "repairs",
          target: "the rail line",
          outcome: "the oath is renewed",
          text: "Keeper Halden finishes the repair.",
          trigger: { event: "afterAction", actionId: "hub_fuel", success: true },
          choices: [{ id: "c2", label: "File the report", next: null }],
        },
      ],
    });
  });

  await page.locator('#encounter-choices button[data-act-id="hub_rest"]').click();
  await expect(page.locator("#cutscene-overlay")).toBeVisible();
  await page.locator("#cutscene-btn-a").click();
  await expect(page.locator("#cutscene-overlay")).toBeHidden();
  await page.waitForFunction(
    () => (window as AbandonDebugWindow).__rift?.voyage.getPhase() === "IDLE",
  );

  await page.locator("#tab-library").click();
  await expect(page.locator("#pane-library")).toBeInViewport({ ratio: 0.99 });
  const book = page.locator('.library-book--story[data-library-story="e2e:abandon-story"]');
  await expect(book).toHaveAttribute("data-story-status", "active");
  await expect(book).toHaveAttribute("aria-label", "The Keeper's Oath, In progress");
  await expect(book.locator(".library-book-ribbon")).toHaveCount(1);
  await book.click();
  const dialog = page.locator("#library-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.locator("#library-story-status")).toHaveText("In progress");
  await expect(page.locator("#library-story-waiting")).toBeVisible();
  await expect(page.locator("#library-story-waiting")).toHaveText("Waiting for: Buy Fuel");
  await expect(page.locator("#library-story-step")).toContainText(
    "Next: Keeper Halden repairs the rail line",
  );
  await expect(page.locator("#library-story-trace li")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.locator("#tab-bridge").click();
  await expect(page.locator("#pane-bridge")).toBeInViewport({ ratio: 0.99 });
  await page.evaluate(() => {
    const app = (window as AbandonDebugWindow).__rift;
    if (!app) throw new Error("debug app unavailable");
    app.voyage.state.fuel = 50;
    app.engine.updateUI();
  });
  await page.locator("#btn-travel").click();
  await expect(page.locator("#stat-sector")).toHaveText("Waypoint 2");

  await page.locator("#tab-library").click();
  await expect(page.locator("#pane-library")).toBeInViewport({ ratio: 0.99 });
  await expect(book).toHaveAttribute("data-story-status", "abandoned");
  await expect(book).toHaveAttribute("aria-label", "The Keeper's Oath, Abandoned");
  await expect(book.locator(".library-book-ribbon")).toHaveCount(0);
  await expect(book.locator(".library-book-wear")).toHaveCount(1);
  await expect(book.locator(".library-book-wear")).toHaveAttribute("aria-hidden", "true");
  const weathered = await book.evaluate((node) => {
    const wear = node.querySelector<HTMLElement>(".library-book-wear")!;
    const label = node.querySelector<HTMLElement>(".library-book-title")!;
    const wearStyle = getComputedStyle(wear);
    const wearBox = wear.getBoundingClientRect();
    return {
      mask: wearStyle.maskImage,
      wearMatchesBook:
        Math.abs(wearBox.width - node.clientWidth) < 1 &&
        Math.abs(wearBox.height - node.clientHeight) < 1,
      labelBackground: getComputedStyle(label).backgroundImage,
    };
  });
  expect(weathered.mask).toContain("radial-gradient");
  expect(weathered.wearMatchesBook).toBe(true);
  expect(weathered.labelBackground).toContain("radial-gradient");
  await page.screenshot({ path: "artifacts/prototype-proof/library-abandoned.png" });

  await book.click();
  await expect(dialog).toBeVisible();
  await expect(page.locator("#library-story-status")).toHaveText("Abandoned");
  await expect(page.locator("#library-story-status")).toHaveClass(/story-abandoned/);
  await expect(page.locator("#library-story-waiting")).toBeHidden();
  await expect(page.locator("#library-story-step")).toBeHidden();
  await expect(page.locator("#library-story-trace li")).toHaveCount(1);
  await page.screenshot({ path: "artifacts/prototype-proof/library-abandoned-open.png" });
});
