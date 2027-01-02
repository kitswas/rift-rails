import { expect, test, type Page } from "@playwright/test";

interface LibraryDebugWindow extends Window {
  __rift?: {
    voyage: {
      getPhase(): string;
      adjustResource(resource: string, amount: number): void;
      state: {
        storyProgress: Record<
          string,
          {
            status: string;
            nodeId: string;
            waiting: boolean;
            trace: Array<{ nodeId: string; choiceId: string }>;
          }
        >;
      };
    };
    engine: {
      notePluginMutation(): void;
    };
    storylines?: {
      register(pluginId: string, def: unknown): void;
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
      bookTransforms: books.map((book) => {
        const style = getComputedStyle(book);
        return {
          rotate: style.rotate,
          translate: style.translate,
          scale: style.scale,
          tilt: book.style.getPropertyValue("--paper-tilt"),
          dx: book.style.getPropertyValue("--paper-dx"),
          noiseScale: book.style.getPropertyValue("--paper-scale"),
          backgroundClip: style.backgroundClip,
        };
      }),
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
  for (const book of shelf.bookTransforms) {
    expect(["none", "0deg"]).toContain(book.rotate);
    expect(book.translate).toBe("none");
    expect(book.scale).toBe("none");
    expect(book.tilt).toBe("");
    expect(book.dx).toBe("");
    expect(book.noiseScale).toBe("");
    expect(book.backgroundClip).toMatch(/^padding-box(, padding-box)*$/);
  }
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

test("Library shelves active, completed, and waiting storylines as books", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await startVoyage(page);
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const app = (window as LibraryDebugWindow).__rift;
    if (!app?.storylines) throw new Error("storylines unavailable");
    const story = (id: string, title: string, description: string) => ({
      id,
      title,
      description,
      start: { event: "afterAction", actionId: "res_harvest", success: true },
      first: "n1",
      nodes: [
        {
          id: "n1",
          actor: "Keeper Halden",
          verb: "inspects",
          target: "the splintered tie",
          outcome: "the rail is freed",
          text: "Keeper Halden inspects the splintered tie.",
          choices: [{ id: "c1", label: "Drill the splintered tie", next: null }],
        },
      ],
    });
    const definitions: Array<[string, string, string]> = [
      [
        "active-story",
        "The Keeper's Oath",
        "Keeper Halden chooses how to repair the old rail line after a splintered tie pinches the vapor vent.",
      ],
      [
        "complete-story",
        "The Unclaimed Crate That Waited Beneath the Depot Sign-Lamp",
        "Courier Sable chooses how to earn her name when an unclaimed crate appears at the depot.",
      ],
      ["waiting-story", "The Glass Ledger", "Waiting for the depot crate."],
      [
        "active-two",
        "The Second Watch",
        "A second active storyline used to verify shelf wrapping.",
      ],
    ];
    for (const [id, title, description] of definitions) {
      app.storylines.register("e2e", story(id, title, description));
    }
    const progress = app.voyage.state.storyProgress;
    progress["e2e:active-story"] = {
      status: "active",
      nodeId: "n1",
      waiting: false,
      trace: [],
    };
    progress["e2e:complete-story"] = {
      status: "complete",
      nodeId: "n1",
      waiting: false,
      trace: [{ nodeId: "n1", choiceId: "c1" }],
    };
    progress["e2e:active-two"] = {
      status: "active",
      nodeId: "n1",
      waiting: false,
      trace: [],
    };
    app.storylines.register("e2e", story("refresh-slot", "Refresh Slot", "Refresh slot."));
  });

  await openLibrary(page);
  await expect(page.locator(".library-shelf--stories")).toHaveCount(2);
  await expect(page.locator(".library-book--story")).toHaveCount(3);
  await expect(page.locator(".library-undiscovered")).toHaveCount(2);
  await expect(
    page.locator(".library-story-shelves .library-shelf").first().locator("li"),
  ).toHaveCount(3);
  await expect(
    page.locator(".library-story-shelves .library-shelf").nth(1).locator("li"),
  ).toHaveCount(2);

  const activeBook = page.locator('.library-book--story[data-library-story="e2e:active-story"]');
  const completeBook = page.locator(
    '.library-book--story[data-library-story="e2e:complete-story"]',
  );
  await expect(activeBook).toHaveAttribute("data-story-status", "active");
  await expect(activeBook).toHaveAttribute("aria-label", "The Keeper's Oath, In progress");
  await expect(activeBook.locator(".library-book-ribbon")).toHaveCount(1);
  await expect(activeBook.locator(".library-book-stamp")).toHaveCount(0);
  await expect(activeBook.locator(".library-book-latch")).toHaveCount(0);
  await expect(completeBook).toHaveAttribute("data-story-status", "complete");
  await expect(completeBook).toHaveAttribute(
    "aria-label",
    "The Unclaimed Crate That Waited Beneath the Depot Sign-Lamp, Complete",
  );
  await expect(completeBook.locator(".library-book-ribbon")).toHaveCount(0);
  await expect(completeBook.locator(".library-book-stamp")).toHaveCount(0);
  await expect(completeBook.locator(".library-book-latch")).toHaveCount(1);
  await expect(completeBook.locator(".library-book-latch")).toHaveAttribute("aria-hidden", "true");

  const ghost = page.locator(".library-undiscovered").first();
  await expect(ghost).toHaveAttribute("data-story-status", "waiting");
  await expect(ghost.locator(".library-undiscovered-mark")).toHaveText("?");
  await expect(ghost.locator(".visually-hidden")).toHaveText("Waiting for Trigger");
  await expect(ghost.locator("button")).toHaveCount(0);
  expect(await ghost.evaluate((node) => (node as HTMLElement).tabIndex)).toBe(-1);
  expect(
    await page.evaluate(() => {
      const ghostEl = document.querySelector<HTMLElement>(".library-undiscovered")!;
      const mark = ghostEl.querySelector<HTMLElement>(".library-undiscovered-mark")!;
      return {
        text: ghostEl.textContent ?? "",
        border: getComputedStyle(ghostEl).borderStyle,
        background: getComputedStyle(ghostEl).backgroundColor,
        markHidden: mark.getAttribute("aria-hidden"),
      };
    }),
  ).toMatchObject({ border: "dotted", background: "rgba(0, 0, 0, 0)", markHidden: "true" });

  const spines = await page.evaluate(() => {
    const background = (selector: string) => {
      const node = document.querySelector<HTMLElement>(selector);
      return node ? getComputedStyle(node).backgroundImage : "";
    };
    return {
      reference: background('.library-book[data-library-volume="turns"]'),
      active: background('.library-book--story[data-story-status="active"]'),
      complete: background('.library-book--story[data-story-status="complete"]'),
    };
  });
  expect(spines.active).not.toBe(spines.reference);
  expect(spines.complete).not.toBe(spines.reference);
  expect(spines.complete).not.toBe(spines.active);
  const storyTransforms = await page.locator(".library-book--story").evaluateAll((nodes) =>
    nodes.map((node) => {
      const style = getComputedStyle(node);
      return {
        rotate: style.rotate,
        translate: style.translate,
        scale: style.scale,
        backgroundClip: style.backgroundClip,
      };
    }),
  );
  for (const transform of storyTransforms) {
    expect(["none", "0deg"]).toContain(transform.rotate);
    expect(transform.translate).toBe("none");
    expect(transform.scale).toBe("none");
    expect(transform.backgroundClip).toMatch(/^padding-box(, padding-box)*$/);
  }

  const order = await page.evaluate(() =>
    Array.from(document.querySelectorAll("#library-story-shelves li > *")).map((node) => {
      const element = node as HTMLElement;
      return element.dataset.libraryStory ?? element.dataset.storyStatus ?? "";
    }),
  );
  expect(order).toEqual([
    "e2e:active-story",
    "e2e:complete-story",
    "waiting",
    "e2e:active-two",
    "waiting",
  ]);
  await page.screenshot({ path: "artifacts/prototype-proof/library-stories-wide.png" });

  await activeBook.click();
  const dialog = page.locator("#library-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-labelledby", "library-title-story");
  await expect(page.locator("#library-title-story")).toHaveText("The Keeper's Oath");
  await expect(page.locator("#library-story-status")).toHaveText("In progress");
  await expect(page.locator("#library-story-status")).toHaveClass(/story-active/);
  await expect(page.locator("#library-story-description")).toContainText(
    "Keeper Halden chooses how to repair the old rail line",
  );
  await expect(page.locator("#library-story-step")).toHaveText(
    "Next: Keeper Halden inspects the splintered tie: the rail is freed",
  );
  await expect(page.locator("#library-story-trace")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(activeBook).toBeFocused();

  await page.evaluate(() => {
    const app = (window as LibraryDebugWindow).__rift;
    if (!app?.storylines) throw new Error("storylines unavailable");
    const progress = app.voyage.state.storyProgress["e2e:active-story"];
    if (!progress) throw new Error("active storyline progress missing");
    progress.status = "complete";
    app.storylines.register("e2e", {
      id: "refresh-two",
      title: "Another Waiting Slot",
      description: "Triggers a shelf refresh after completion.",
      start: { event: "afterAction", actionId: "res_harvest", success: true },
      first: "n1",
      nodes: [
        {
          id: "n1",
          actor: "Keeper Halden",
          verb: "inspects",
          target: "the splintered tie",
          outcome: "the rail is freed",
          text: "Keeper Halden inspects the splintered tie.",
          choices: [{ id: "c1", label: "Continue", next: null }],
        },
      ],
    });
  });
  await expect(activeBook).toHaveAttribute("data-story-status", "complete");
  await expect(activeBook).toHaveAttribute("aria-label", "The Keeper's Oath, Complete");
  await expect(activeBook.locator(".library-book-stamp")).toHaveCount(0);
  await expect(activeBook.locator(".library-book-latch")).toHaveCount(1);
  await expect(activeBook.locator(".library-book-ribbon")).toHaveCount(0);
  await expect(activeBook).toBeFocused();
  await expect(page.locator("#library-story-shelves li > *").first()).toHaveAttribute(
    "data-library-story",
    "e2e:active-story",
  );
  await expect(page.locator("#story-journal")).toContainText("The Keeper's Oath: Complete");

  await completeBook.click();
  await expect(dialog).toBeVisible();
  await expect(page.locator("#library-title-story")).toHaveText(
    "The Unclaimed Crate That Waited Beneath the Depot Sign-Lamp",
  );
  await expect(page.locator("#library-story-status")).toHaveText("Complete");
  await expect(page.locator("#library-story-status")).toHaveClass(/story-complete/);
  await expect(page.locator("#library-story-trace")).toBeVisible();
  await expect(page.locator("#library-story-trace li")).toHaveText(
    "Keeper Halden inspects the splintered tie: the rail is freed. Choice: Drill the splintered tie",
  );
  await page.screenshot({ path: "artifacts/prototype-proof/library-stories-open.png" });
  await page.locator("#library-close").click();
  await expect(dialog).toBeHidden();
  await expect(completeBook).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(80);
  await expect(page.locator("#pane-library")).toBeInViewport({ ratio: 0.99 });
  await page.locator("#library-story-shelves").scrollIntoViewIfNeeded();
  const overflow = await page.evaluate(() => {
    const pane = document.getElementById("pane-library")!;
    const caseEl = pane.querySelector<HTMLElement>(".library-case")!;
    const stories = pane.querySelector<HTMLElement>("#library-story-shelves")!;
    return {
      paneScroll: pane.scrollWidth,
      paneClient: pane.clientWidth,
      caseScroll: caseEl.scrollWidth,
      caseClient: caseEl.clientWidth,
      storyScroll: stories.scrollWidth,
      storyClient: stories.clientWidth,
    };
  });
  expect(overflow.paneScroll).toBeLessThanOrEqual(overflow.paneClient);
  expect(overflow.caseScroll).toBeLessThanOrEqual(overflow.caseClient);
  expect(overflow.storyScroll).toBeLessThanOrEqual(overflow.storyClient);
  await page.screenshot({ path: "artifacts/prototype-proof/library-stories-narrow.png" });
});

test("Library books stay untransformed and clipped at fractional UI zoom", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1.25,
  });
  const page = await context.newPage();
  await startVoyage(page);
  await openLibrary(page);

  const books = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".library-book")].map((book) => {
      const style = getComputedStyle(book);
      return {
        rotate: style.rotate,
        translate: style.translate,
        scale: style.scale,
        noise: book.style.getPropertyValue("--paper-tilt"),
        backgroundClip: style.backgroundClip,
      };
    }),
  );
  expect(books.length).toBe(5);
  for (const book of books) {
    expect(["none", "0deg"]).toContain(book.rotate);
    expect(book.translate).toBe("none");
    expect(book.scale).toBe("none");
    expect(book.noise).toBe("");
    expect(book.backgroundClip).toMatch(/^padding-box(, padding-box)*$/);
  }
  await page.screenshot({
    path: "artifacts/prototype-proof/library-spine-fractional-zoom.png",
  });
  await context.close();
});

test("Voyage Journal book opens the journal directly from the Library", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await startVoyage(page);
  await openLibrary(page);
  await expect(page.locator("#btn-open-journal")).toBeEnabled();
  await expect(page.locator("#btn-open-journal")).toHaveText("Voyage Journal");
  await expect(page.locator("#library-story-shelves .library-shelf")).toHaveCount(0);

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
