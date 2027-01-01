import { expect, test, type Page } from "@playwright/test";

async function startVoyage(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
}

async function hudFit(page: Page) {
  return page.evaluate(() => {
    const bar = document.getElementById("hud-bar");
    if (!bar) return null;
    const cells = [...bar.querySelectorAll<HTMLElement>(".hud-cell")];
    // Slight paper tilt/offset makes exact tops differ within a row; cluster by center.
    const rowCenters: number[] = [];
    for (const cell of cells) {
      const rect = cell.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      if (!rowCenters.some((existing) => Math.abs(existing - center) < 20)) {
        rowCenters.push(center);
      }
    }
    return {
      barOverflow: bar.scrollWidth - bar.clientWidth,
      rows: rowCenters.length,
      labels: cells.map((cell) => cell.querySelector("span")?.textContent?.trim() ?? ""),
      cells: cells.map((cell) => {
        const rect = cell.getBoundingClientRect();
        const clippedSpans = [...cell.querySelectorAll<HTMLElement>("span")]
          .filter((span) => {
            const spanRect = span.getBoundingClientRect();
            return (
              span.scrollWidth > span.clientWidth + 1 ||
              spanRect.left < rect.left - 0.5 ||
              spanRect.right > rect.right + 0.5
            );
          })
          .map((span) => span.textContent ?? "");
        return {
          text: (cell.textContent ?? "").replace(/\s+/g, " ").trim(),
          left: rect.left,
          right: rect.right,
          clippedSpans,
        };
      }),
    };
  });
}

async function expectHudFits(page: Page, width: number, rows: number): Promise<void> {
  const fit = await hudFit(page);
  expect(fit).not.toBeNull();
  expect(fit?.barOverflow ?? 1).toBeLessThanOrEqual(1);
  expect(fit?.cells).toHaveLength(6);
  expect(fit?.rows).toBe(rows);
  expect(fit?.labels).toEqual(["Hull", "Fuel", "Flux", "Energy", "Waypoint", "Reputation"]);
  for (const cell of fit?.cells ?? []) {
    expect(cell.left, cell.text).toBeGreaterThanOrEqual(-0.5);
    expect(cell.right, cell.text).toBeLessThanOrEqual(width + 0.5);
    expect(cell.clippedSpans, cell.text).toEqual([]);
  }
}

test("HUD fits six stats: one row desktop, two rows mobile, in fixed order", async ({ page }) => {
  await startVoyage(page, 1280, 800);
  await expectHudFits(page, 1280, 1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectHudFits(page, 390, 2);

  await page.setViewportSize({ width: 320, height: 844 });
  await expectHudFits(page, 320, 2);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expectHudFits(page, 390, 2);
});
