import { expect, test, type Page } from "@playwright/test";

async function startVoyage(page: Page): Promise<void> {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#btn-explore").waitFor({ state: "visible" });
}

async function showSensors(page: Page): Promise<void> {
  await page.locator("#tab-sensors").click();
  await expect(page.locator("#tab-sensors")).toHaveClass(/active/);
  await expect(page.locator("#pane-sensors")).toBeInViewport({ ratio: 0.99 });
}

async function overflow(page: Page): Promise<{
  paneScroll: number;
  paneClient: number;
  panelScroll: number;
  panelClient: number;
  logScroll: number;
  logClient: number;
  docScroll: number;
  docClient: number;
}> {
  return page.evaluate(() => {
    const pane = document.getElementById("pane-sensors")!;
    const panel = pane.querySelector<HTMLElement>(".panel-card")!;
    const log = document.getElementById("story-log")!;
    return {
      paneScroll: pane.scrollWidth,
      paneClient: pane.clientWidth,
      panelScroll: panel.scrollWidth,
      panelClient: panel.clientWidth,
      logScroll: log.scrollWidth,
      logClient: log.clientWidth,
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
    };
  });
}

test("Journey Log lives in Sensors and folds to the bottom of the panel", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startVoyage(page);

  await expect(page.locator("#pane-bridge #story-log")).toHaveCount(0);
  await expect(page.locator("#pane-sensors #story-log")).toHaveCount(1);
  await expect(page.locator("#story-log")).toHaveAttribute("role", "log");
  await expect(page.locator("#story-log")).toHaveAttribute("aria-live", "polite");
  await expect(page.locator("#story-log")).toHaveAttribute("aria-labelledby", "story-log-title");
  await expect(page.locator("#story-log-title")).toHaveText("Journey Log");
  await expect(page.locator("#story-log > div").first()).toBeVisible();
  const beforeCount = await page.locator("#story-log > div").count();

  const bridge = await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>("#pane-bridge .panel-card")!;
    const location = document.getElementById("location-type")!.getBoundingClientRect();
    const actions = document.getElementById("action-buttons")!.getBoundingClientRect();
    return {
      panelHeight: panel.getBoundingClientRect().height,
      gap: actions.top - location.bottom,
      actionsTop: actions.top,
      logInside: Boolean(document.querySelector("#pane-bridge #story-log")),
    };
  });
  expect(bridge.logInside).toBe(false);
  expect(bridge.gap).toBeGreaterThanOrEqual(0);
  expect(bridge.gap).toBeLessThan(24);
  await page.screenshot({ path: "artifacts/prototype-proof/bridge-no-log-wide.png" });

  await page.locator("#btn-explore").click();
  await expect(page.locator("#encounter-choices button").first()).toBeVisible();
  await expect
    .poll(async () => page.locator("#story-log > div").count())
    .toBeGreaterThan(beforeCount);

  await showSensors(page);
  const layout = await page.evaluate(() => {
    const pane = document.getElementById("pane-sensors")!;
    const panel = pane.querySelector<HTMLElement>(".panel-card")!;
    const art = document.getElementById("art-display")!.getBoundingClientRect();
    const grid = pane.querySelector<HTMLElement>(".telemetry-grid")!.getBoundingClientRect();
    const heading = document.getElementById("story-log-title")!.getBoundingClientRect();
    const log = document.getElementById("story-log")!;
    const logRect = log.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const style = getComputedStyle(log);
    return {
      artBottom: art.bottom,
      gridTop: grid.top,
      gridBottom: grid.bottom,
      headingTop: heading.top,
      headingBottom: heading.bottom,
      logTop: logRect.top,
      logBottom: logRect.bottom,
      logHeight: logRect.height,
      panelTop: panelRect.top,
      panelBottom: panelRect.bottom,
      panelHeight: panelRect.height,
      overflowY: style.overflowY,
      maxHeight: style.maxHeight,
      minHeight: style.minHeight,
    };
  });
  expect(layout.gridTop).toBeGreaterThanOrEqual(layout.artBottom);
  expect(layout.headingTop).toBeGreaterThan(layout.gridBottom);
  expect(layout.logTop).toBeGreaterThan(layout.headingBottom);
  expect(layout.logHeight).toBeGreaterThanOrEqual(160);
  expect(layout.logBottom).toBeLessThanOrEqual(layout.panelBottom);
  const panelBottomGap = layout.panelBottom - layout.logBottom;
  expect(panelBottomGap).toBeGreaterThanOrEqual(8);
  expect(panelBottomGap).toBeLessThanOrEqual(20);
  expect(layout.overflowY).toBe("auto");
  expect(layout.maxHeight).toBe("none");

  const sizes = await overflow(page);
  expect(sizes.paneScroll).toBeLessThanOrEqual(sizes.paneClient);
  expect(sizes.panelScroll).toBeLessThanOrEqual(sizes.panelClient);
  expect(sizes.logScroll).toBeLessThanOrEqual(sizes.logClient);
  expect(sizes.docScroll).toBeLessThanOrEqual(sizes.docClient);
  await page.screenshot({ path: "artifacts/prototype-proof/sensors-log-wide.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await showSensors(page);
  const narrow = await overflow(page);
  expect(narrow.paneScroll).toBeLessThanOrEqual(narrow.paneClient);
  expect(narrow.panelScroll).toBeLessThanOrEqual(narrow.panelClient);
  expect(narrow.logScroll).toBeLessThanOrEqual(narrow.logClient);
  expect(narrow.docScroll).toBeLessThanOrEqual(narrow.docClient);
  expect(
    await page.locator("#story-log").evaluate((node) => node.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(160);
  await page.screenshot({ path: "artifacts/prototype-proof/sensors-log-narrow.png" });

  await page.setViewportSize({ width: 320, height: 568 });
  await showSensors(page);
  const short = await overflow(page);
  expect(short.paneScroll).toBeLessThanOrEqual(short.paneClient);
  expect(short.panelScroll).toBeLessThanOrEqual(short.panelClient);
  expect(short.logScroll).toBeLessThanOrEqual(short.logClient);
  expect(short.docScroll).toBeLessThanOrEqual(short.docClient);
  await page.locator("#story-log").scrollIntoViewIfNeeded();
  await expect(page.locator("#story-log")).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: "artifacts/prototype-proof/sensors-log-short.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await showSensors(page);
  await page.screenshot({ path: "artifacts/prototype-proof/sensors-log-reduced-motion.png" });
});
