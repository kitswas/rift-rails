import { expect, test, type Page } from "@playwright/test";

interface NoiseSample {
  selector: string;
  tilt: string;
  dx: string;
  dy: string;
  scale: string;
  rotate: string;
  translate: string;
  cssScale: string;
}

async function startVoyage(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#btn-explore").waitFor({ state: "visible" });
}

async function readNoise(page: Page): Promise<NoiseSample[]> {
  return page.evaluate(() => {
    const selectors = [
      "#hud-bar .hud-cell[data-inspect='hull']",
      "#hud-bar .hud-cell[data-inspect='fuel']",
      "#hud-bar .hud-cell[data-inspect='flux']",
      "#action-buttons #btn-explore",
      "#action-buttons #btn-travel",
      ".outfit-card[data-inspect='module']",
      ".outfit-card[data-inspect='carriage']",
      "#bottom-nav #tab-bridge",
      "#story-log",
    ];
    return selectors.map((selector) => {
      const el = document.querySelector<HTMLElement>(selector)!;
      const cs = getComputedStyle(el);
      return {
        selector,
        tilt: el.style.getPropertyValue("--paper-tilt").trim(),
        dx: el.style.getPropertyValue("--paper-dx").trim(),
        dy: el.style.getPropertyValue("--paper-dy").trim(),
        scale: el.style.getPropertyValue("--paper-scale").trim(),
        rotate: cs.rotate,
        translate: cs.translate,
        cssScale: cs.scale,
      };
    });
  });
}

function noiseValues(samples: NoiseSample[]): string[][] {
  return samples.map((sample) => [sample.tilt, sample.dx, sample.dy, sample.scale]);
}

test("paper objects carry size/tilt noise that changes after a jump, wood stays straight", async ({
  page,
}) => {
  await startVoyage(page);
  const before = await readNoise(page);
  expect(before).toHaveLength(9);

  for (const sample of before) {
    expect(sample.scale, sample.selector).toMatch(/^[01]\.\d{3}$/);
    expect(Number.parseFloat(sample.scale), sample.selector).toBeLessThan(1.02);
    expect(sample.translate, sample.selector).not.toBe("none");
    expect(sample.cssScale, sample.selector).not.toBe("none");
    expect(sample.tilt, sample.selector).toMatch(/^-?\d+\.\d+deg$/);
    expect(Number.parseFloat(sample.tilt), sample.selector).not.toBe(0);
  }

  const books = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".library-book")].map((book) => {
      const cs = getComputedStyle(book);
      return {
        rotate: cs.rotate,
        translate: cs.translate,
        scale: cs.scale,
        tilt: book.style.getPropertyValue("--paper-tilt"),
        dx: book.style.getPropertyValue("--paper-dx"),
        noiseScale: book.style.getPropertyValue("--paper-scale"),
        backgroundClip: cs.backgroundClip,
      };
    }),
  );
  expect(books.length).toBeGreaterThan(0);
  for (const book of books) {
    expect(["none", "0deg"]).toContain(book.rotate);
    expect(book.translate).toBe("none");
    expect(book.scale).toBe("none");
    expect(book.tilt).toBe("");
    expect(book.dx).toBe("");
    expect(book.noiseScale).toBe("");
    expect(book.backgroundClip).toMatch(/^padding-box(, padding-box)*$/);
  }

  const hudTilts = before.slice(0, 3).map((sample) => sample.tilt);
  expect(new Set(hudTilts).size).toBeGreaterThan(1);
  const scales = before.map((sample) => sample.scale);
  expect(new Set(scales).size).toBeGreaterThan(1);

  const wood = await page.evaluate(() =>
    ["#hud-bar", "#bottom-nav", "#pane-bridge .panel-card", "#pane-library .library-shelf"].map(
      (selector) => {
        const el = document.querySelector<HTMLElement>(selector)!;
        const cs = getComputedStyle(el);
        return {
          selector,
          rotate: cs.rotate,
          translate: cs.translate,
          scale: cs.scale,
          tilt: el.style.getPropertyValue("--paper-tilt"),
        };
      },
    ),
  );
  for (const board of wood) {
    expect(board.rotate, board.selector).toBe("none");
    expect(board.translate, board.selector).toBe("none");
    expect(board.scale, board.selector).toBe("none");
    expect(board.tilt, board.selector).toBe("");
  }

  await page.locator("#btn-travel").click();
  await expect(page.locator("#stat-sector")).toHaveText("Waypoint 2");

  const after = await readNoise(page);
  expect(noiseValues(after)).not.toEqual(noiseValues(before));
  expect(noiseValues(after.slice(0, 3))).not.toEqual(noiseValues(before.slice(0, 3)));
  expect(after[5]?.tilt).not.toBe(before[5]?.tilt);
  expect(after[7]?.tilt).not.toBe(before[7]?.tilt);
});

test("dynamic action tickets are each slightly off-square", async ({ page }) => {
  await startVoyage(page);
  await page.locator("#btn-explore").click();
  const tickets = page.locator("#encounter-choices button.action-ticket");
  await expect(tickets.first()).toBeVisible();
  const tilts = await tickets.evaluateAll((nodes) =>
    nodes.map((node) => getComputedStyle(node).rotate),
  );
  expect(tilts.length).toBeGreaterThan(1);
  expect(new Set(tilts).size).toBeGreaterThan(1);
  for (const tilt of tilts) {
    expect(tilt).not.toBe("none");
    expect(tilt).not.toBe("0deg");
  }
});

test("library pane keeps no horizontal scroll range with paper noise", async ({ page }) => {
  await startVoyage(page);
  await page.locator("#tab-library").click();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    const sizes = await page.evaluate(() => {
      const pane = document.getElementById("pane-library")!;
      const content = pane.querySelector<HTMLElement>(".library-case")!;
      return {
        pane: { client: pane.clientWidth, scroll: pane.scrollWidth },
        content: { client: content.clientWidth, scroll: content.scrollWidth },
      };
    });
    expect(sizes.pane.scroll, `pane at ${width}`).toBeLessThanOrEqual(sizes.pane.client);
    expect(sizes.content.scroll, `content at ${width}`).toBeLessThanOrEqual(sizes.content.client);
  }
});
