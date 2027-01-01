import { expect, test, type Page } from "@playwright/test";

interface LibraryDebugWindow extends Window {
  __rift?: {
    voyage: {
      getPhase(): string;
      adjustResource(resource: string, amount: number): void;
    };
    engine: {
      notePluginMutation(): void;
    };
  };
}

const SHELF_TITLES = [
  "How a Turn Goes",
  "What the Gauges Mean",
  "Improving the Crucible Engine",
  "When You Are Stuck",
  "Voyage Journal",
];

const VOLUMES = [
  { key: "turns", title: "How a Turn Goes", text: "Spend Energy to see what you can do here." },
  { key: "gauges", title: "What the Gauges Mean", text: "The Train's outer shell." },
  {
    key: "engine",
    title: "Improving the Crucible Engine",
    text: "Each Engine Tier adds 1 max Energy.",
  },
  {
    key: "stuck",
    title: "When You Are Stuck",
    text: "Burner offers ways to gain Fuel",
  },
] as const;

async function startVoyage(page: Page): Promise<void> {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#btn-explore").waitFor({ state: "visible" });
}

async function openLibrary(page: Page): Promise<void> {
  await page.locator("#tab-library").click();
  await expect(page.locator("#tab-library")).toHaveClass(/active/);
  await expect(page.locator("#pane-library")).toBeVisible();
  await expect(page.locator("#pane-library")).toBeInViewport({ ratio: 0.99 });
}

async function openVolume(page: Page, key: string): Promise<void> {
  await page.locator(`#pane-library .library-book[data-library-volume="${key}"]`).click();
  await expect(page.locator("#library-dialog")).toBeVisible();
}

interface DialogOverflow {
  dialogScroll: number;
  dialogClient: number;
  leafScroll: number;
  leafClient: number;
  bodyScroll: number;
  bodyClient: number;
  volumeScroll: number;
  volumeClient: number;
  viewport: number;
  documentScroll: number;
  documentClient: number;
}

async function dialogOverflow(page: Page): Promise<DialogOverflow> {
  return page.evaluate(() => {
    const dialog = document.getElementById("library-dialog") as HTMLDialogElement;
    const leaf = dialog.querySelector<HTMLElement>(".library-leaf")!;
    const body = dialog.querySelector<HTMLElement>(".library-leaf-body")!;
    const visible = dialog.querySelector<HTMLElement>(".library-volume:not([hidden])")!;
    return {
      dialogScroll: dialog.scrollWidth,
      dialogClient: dialog.clientWidth,
      leafScroll: leaf.scrollWidth,
      leafClient: leaf.clientWidth,
      bodyScroll: body.scrollWidth,
      bodyClient: body.clientWidth,
      volumeScroll: visible.scrollWidth,
      volumeClient: visible.clientWidth,
      viewport: window.innerWidth,
      documentScroll: document.documentElement.scrollWidth,
      documentClient: document.documentElement.clientWidth,
    };
  });
}

test("Library shelf opens each volume as a dialog and returns focus to its book", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startVoyage(page);
  await openLibrary(page);

  await expect(page.locator("#pane-library h2")).toHaveText("Library");
  await expect(page.locator("#tab-library")).toHaveText("Library");
  await expect(page.locator("#pane-library .library-book")).toHaveCount(5);
  await expect(page.locator(".library-shelf--upper .library-book")).toHaveCount(3);
  await expect(page.locator(".library-shelf--lower .library-book")).toHaveCount(2);
  await expect(page.locator(".library-book")).toHaveText(SHELF_TITLES);

  const shelf = await page.evaluate(() => {
    const books = [...document.querySelectorAll<HTMLElement>(".library-book")];
    const shelves = [...document.querySelectorAll<HTMLElement>(".library-shelf")];
    const caseEl = document.querySelector<HTMLElement>(".library-case")!;
    const first = books[0]!;
    return {
      targetHeights: books.map((book) => book.getBoundingClientRect().height),
      caseBg: getComputedStyle(caseEl).backgroundColor,
      shelfTransforms: shelves.map((shelf) => {
        const style = getComputedStyle(shelf);
        return { rotate: style.rotate, translate: style.translate, scale: style.scale };
      }),
      bookTilt: first.style.getPropertyValue("--paper-tilt").trim(),
      bookRotate: getComputedStyle(first).rotate,
      bookBackground: getComputedStyle(first).backgroundImage,
      bookColor: getComputedStyle(first).color,
    };
  });
  expect(Math.min(...shelf.targetHeights)).toBeGreaterThanOrEqual(44);
  expect(shelf.caseBg).not.toBe("rgba(0, 0, 0, 0)");
  for (const transform of shelf.shelfTransforms) {
    expect(transform.rotate).toBe("none");
    expect(transform.translate).toBe("none");
    expect(transform.scale).toBe("none");
  }
  expect(shelf.bookTilt).not.toBe("");
  expect(shelf.bookRotate).not.toBe("none");
  expect(shelf.bookBackground).not.toBe("none");
  expect(shelf.bookColor).not.toBe("rgb(255, 255, 255)");

  const widths = await page.evaluate(() => {
    const pane = document.getElementById("pane-library")!;
    const caseEl = pane.querySelector<HTMLElement>(".library-case")!;
    return {
      paneScroll: pane.scrollWidth,
      paneClient: pane.clientWidth,
      caseScroll: caseEl.scrollWidth,
      caseClient: caseEl.clientWidth,
    };
  });
  expect(widths.paneScroll).toBeLessThanOrEqual(widths.paneClient);
  expect(widths.caseScroll).toBeLessThanOrEqual(widths.caseClient);

  await page.screenshot({ path: "artifacts/prototype-proof/library-wide.png" });

  for (const volume of VOLUMES) {
    await openVolume(page, volume.key);
    const dialog = page.locator("#library-dialog");
    expect(await dialog.evaluate((node) => (node as HTMLDialogElement).matches(":modal"))).toBe(
      true,
    );
    await expect(dialog).toHaveAttribute("aria-labelledby", `library-title-${volume.key}`);
    await expect(page.locator(`#library-title-${volume.key}`)).toHaveText(volume.title);
    await expect(page.locator(".library-volume:not([hidden])")).toHaveCount(1);
    const visibleText = await page.locator(".library-volume:not([hidden])").innerText();
    expect(visibleText.replace(/\s+/g, " ")).toContain(volume.text);
    await expect(page.locator("#library-close")).toBeFocused();
    if (volume.key === "engine") {
      await page.keyboard.press("Escape");
    } else {
      await page.locator("#library-close").click();
    }
    await expect(dialog).toBeHidden();
    const focusedVolume = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset.libraryVolume ?? "",
    );
    expect(focusedVolume).toBe(volume.key);
  }
});

test("Library shelf and reader fit narrow, short, and reduced-motion viewports", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startVoyage(page);
  await openLibrary(page);
  await page.screenshot({ path: "artifacts/prototype-proof/library-narrow.png" });

  for (const viewport of [
    { width: 390, height: 844, key: "engine" },
    { width: 320, height: 568, key: "stuck" },
  ]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(80);
    await expect(page.locator("#pane-library")).toBeInViewport({ ratio: 0.99 });
    if (viewport.width === 320) {
      await page.screenshot({ path: "artifacts/prototype-proof/library-small.png" });
    }
    await openVolume(page, viewport.key);
    const overflow = await dialogOverflow(page);
    expect(overflow.dialogScroll).toBeLessThanOrEqual(overflow.dialogClient + 1);
    expect(overflow.leafScroll).toBeLessThanOrEqual(overflow.leafClient + 1);
    expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.bodyClient + 1);
    expect(overflow.volumeScroll).toBeLessThanOrEqual(overflow.volumeClient + 1);
    expect(overflow.documentScroll).toBeLessThanOrEqual(overflow.documentClient + 1);
    const leafBox = await page.locator(".library-leaf").boundingBox();
    expect(leafBox).not.toBeNull();
    expect(leafBox!.x).toBeGreaterThanOrEqual(0);
    expect(leafBox!.x + leafBox!.width).toBeLessThanOrEqual(viewport.width);
    expect(leafBox!.y).toBeGreaterThanOrEqual(0);
    expect(leafBox!.y + leafBox!.height).toBeLessThanOrEqual(viewport.height);
    await expect(page.locator("#library-close")).toBeVisible();
    if (viewport.width === 390) {
      await page.screenshot({ path: "artifacts/prototype-proof/library-open-narrow.png" });
    } else {
      await page.screenshot({ path: "artifacts/prototype-proof/library-open-short.png" });
    }
    await page.keyboard.press("Escape");
    await expect(page.locator("#library-dialog")).toBeHidden();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openVolume(page, "turns");
  expect(
    await page.locator(".library-leaf").evaluate((node) => getComputedStyle(node).animationName),
  ).toBe("none");
  await page.screenshot({ path: "artifacts/prototype-proof/library-reduced-motion.png" });
});

test("Voyage Journal book opens the journal directly from the Library", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await startVoyage(page);
  await openLibrary(page);
  await expect(page.locator("#btn-open-journal")).toBeEnabled();
  await expect(page.locator("#btn-open-journal")).toHaveText("Voyage Journal");
  await expect(page.locator(".library-storylines")).toBeHidden();

  await page.locator("#btn-open-journal").click();
  const journal = page.locator("#journal-dialog");
  await expect(journal).toBeVisible();
  expect(await journal.evaluate((node) => (node as HTMLDialogElement).matches(":modal"))).toBe(
    true,
  );
  await expect(page.locator("#library-dialog")).toBeHidden();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("journal-continue");

  await page.locator("#journal-continue").click();
  await expect(journal).toBeHidden();
  await expect(page.locator("#library-dialog")).toBeHidden();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("btn-open-journal");

  await page.keyboard.press("Escape");
  await expect(page.locator("#btn-open-journal")).toBeVisible();
});

test("terminal wreck closes an open Library volume", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await startVoyage(page);
  await openLibrary(page);
  await openVolume(page, "turns");
  await expect(page.locator("#library-dialog")).toBeVisible();

  await page.evaluate(() => {
    const app = (window as LibraryDebugWindow).__rift;
    app?.voyage.adjustResource("hull", -100);
    app?.engine.notePluginMutation();
  });
  const wreck = page.locator("#wreck-screen");
  await expect(wreck).toBeVisible();
  await expect(page.locator("#library-dialog")).toBeHidden();
  await expect(page.locator("#wreck-title")).toHaveText("TRAIN WRECKED");
  await expect(page.locator("#btn-new-voyage")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(wreck).toBeVisible();
  await expect(page.locator("#game-container")).toHaveAttribute("inert", "");
});
