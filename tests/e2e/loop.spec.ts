import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

interface JournalPageDto {
  chapter: number;
  waypoint: number;
  realm: string;
  difficulty: string;
  problemTag: string;
  stepsTotal: number;
  stepsResolved: number;
  lastTrait: string | null;
  resolved: boolean;
}

type DebugWindow = Window & {
  __rift?: {
    voyage: {
      state: { fuel: number; difficulty?: string; journal: JournalPageDto[] };
      getPhase(): string;
      adjustResource(resource: string, amount: number): void;
      getSnapshot(): {
        dimId: string;
        jumpCount: number;
        tutorialInProgress: boolean;
        journal: JournalPageDto[];
      };
      hooks: {
        onChapterClose?: (
          summary: {
            problemTag: string;
            stepsTotal: number;
            stepsResolved: number;
            lastNodeId: string | null;
            lastTrait: string | null;
          },
          page?: JournalPageDto,
        ) => void;
      };
    };
    engine: {
      updateUI(): void;
      transitionTo(phase: string): boolean;
      lockdownGameOver(message: string): void;
      notePluginMutation(): void;
      resetGame(confirmPrompt?: boolean): void;
      deps: {
        showWreck?: (message: string) => void;
        disableAllButtons: () => void;
      };
    };
    save: { clear(): void };
    sound: { silenceOnDeath(): void };
  };
  __terminalCalls?: string[];
};

const CHAPTER_PREMISE = /^The leg closes at .+ on Waypoint \d+\.$/;
const CLOSE_RESOLVED = "Every Realm Request in this chapter was resolved.";
const CLOSE_UNRESOLVED = "This chapter closes with unresolved Realm Requests.";
const JOURNAL_TITLE = "Voyage Journal";
const JOURNAL_TAG = /^(Supply|Beasts|Ruins|Request)$/;

async function settleJournalAnimation(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const panel = document.querySelector<HTMLElement>("#journal-dialog .wreck-panel");
    const animations = panel?.getAnimations?.({ subtree: true }) ?? [];
    await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)));
    await new Promise(requestAnimationFrame);
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const widths = await page.evaluate(() => {
    const screen = document.getElementById("journal-dialog")!;
    const panel = screen.querySelector<HTMLElement>(".wreck-panel")!;
    return {
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
      screenScroll: screen.scrollWidth,
      screenClient: screen.clientWidth,
      panelScroll: panel.scrollWidth,
      panelClient: panel.clientWidth,
      viewport: window.innerWidth,
    };
  });
  expect(widths.docScroll).toBeLessThanOrEqual(widths.docClient + 1);
  expect(widths.screenScroll).toBeLessThanOrEqual(widths.screenClient + 1);
  expect(widths.panelScroll).toBeLessThanOrEqual(widths.panelClient + 1);
  expect(widths.docClient).toBeLessThanOrEqual(widths.viewport + 1);
}

async function readJournalRows(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const rows: Record<string, string> = {};
    for (const row of document.querySelectorAll<HTMLElement>("#chapter-ledger [data-row]")) {
      rows[row.dataset.row ?? ""] = row.querySelector("dd")?.textContent ?? "";
    }
    return rows;
  });
}

async function journalAnimationName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const leaf = document.querySelector<HTMLElement>("#journal-dialog .scrapbook-leaf");
    if (leaf) return getComputedStyle(leaf).animationName;
    const panel = document.querySelector<HTMLElement>("#journal-dialog .wreck-panel");
    return panel ? getComputedStyle(panel).animationName : "";
  });
}

async function closeJournalWithContinue(page: Page): Promise<void> {
  await page.locator("#journal-continue").click();
  await expect(page.locator("#journal-dialog")).toBeHidden();
}

async function jumpToWaypoint(page: Page, waypoint: number): Promise<void> {
  await page.locator("#btn-travel").click();
  await expect(page.locator("#stat-sector")).toHaveText(`Waypoint ${waypoint}`);
}

async function departNormal(page: Page): Promise<void> {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
}

async function setFuel(page: Page, fuel: number): Promise<void> {
  await page.evaluate((value) => {
    const app = (window as DebugWindow).__rift;
    if (!app) throw new Error("debug app missing");
    app.voyage.state.fuel = value;
    app.engine.updateUI();
  }, fuel);
}

async function spyTerminalCalls(page: Page): Promise<void> {
  await page.evaluate(() => {
    const app = (window as DebugWindow).__rift;
    if (!app) throw new Error("debug app missing");
    const calls: string[] = [];
    (window as DebugWindow).__terminalCalls = calls;
    const wrap = (obj: object, key: string, name: string): void => {
      const record = obj as Record<string, unknown>;
      const original = record[key];
      if (typeof original !== "function") return;
      record[key] = function (this: unknown, ...args: unknown[]): unknown {
        calls.push(name);
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
    };
    wrap(app.save, "clear", "save.clear");
    wrap(app.engine, "lockdownGameOver", "lockdownGameOver");
    wrap(app.engine, "resetGame", "resetGame");
    wrap(app.sound, "silenceOnDeath", "silenceOnDeath");
    wrap(app.engine.deps, "showWreck", "showWreck");
    wrap(app.engine.deps, "disableAllButtons", "disableAllButtons");
    const transition = app.engine.transitionTo.bind(app.engine);
    app.engine.transitionTo = (phase: string): boolean => {
      if (phase === "DEAD" || phase === "STRANDED") calls.push(`phase:${phase}`);
      return transition(phase);
    };
  });
}

async function terminalCalls(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as DebugWindow).__terminalCalls ?? []);
}

async function openSyntheticChapter(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hooks = (window as DebugWindow).__rift?.voyage.hooks;
    hooks?.onChapterClose?.({
      problemTag: "beasts",
      stepsTotal: 2,
      stepsResolved: 1,
      lastNodeId: "res",
      lastTrait: "iron",
    });
  });
  await expect(page.locator("#journal-dialog")).toBeVisible();
}

async function expectFullText(
  page: Page,
  selector: string,
  expected: RegExp | string,
): Promise<void> {
  const info = await page.locator(selector).evaluate((node) => {
    const el = node as HTMLElement;
    const style = getComputedStyle(el);
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    const box = el.getBoundingClientRect();
    const stage =
      node.closest("dialog")?.getBoundingClientRect() ??
      document.getElementById("wreck-screen")?.getBoundingClientRect();
    return {
      text: el.textContent?.replace(/\s+/g, " ").trim() ?? "",
      display: style.display,
      visibility: style.visibility,
      opacity: Number(style.opacity),
      lineClamp: style.webkitLineClamp,
      rects: rects.length,
      boxTop: box.top,
      boxBottom: box.bottom,
      stageTop: stage?.top ?? 0,
      stageBottom: stage?.bottom ?? 0,
      clipped: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
    };
  });
  if (expected instanceof RegExp) expect(info.text).toMatch(expected);
  else expect(info.text).toBe(expected);
  expect(info.display).not.toBe("none");
  expect(info.visibility).not.toBe("hidden");
  expect(info.opacity).toBe(1);
  expect(info.lineClamp === "none" || !info.lineClamp).toBe(true);
  expect(info.rects).toBeGreaterThan(0);
  expect(info.clipped).toBe(false);
  expect(info.boxTop).toBeGreaterThanOrEqual(info.stageTop - 1);
  expect(info.boxBottom).toBeLessThanOrEqual(info.stageBottom + 1);
}

async function expectContinueInView(
  page: Page,
  expectedPosition: "sticky" | "static" = "sticky",
): Promise<void> {
  // The footer must never sit on top of the closing note before any scroll.
  const layout = await page.evaluate(() => {
    const close = document.getElementById("chapter-close")!.getBoundingClientRect();
    const footer = document.querySelector<HTMLElement>("#journal-dialog .wreck-footer")!;
    const footerRect = footer.getBoundingClientRect();
    return {
      closeBottom: close.bottom,
      footerTop: footerRect.top,
      footerPosition: getComputedStyle(footer).position,
    };
  });
  expect(layout.footerPosition).toBe(expectedPosition);
  expect(layout.closeBottom).toBeLessThanOrEqual(layout.footerTop + 1);
  if (expectedPosition === "static") {
    await page.locator("#journal-dialog").evaluate((node) => {
      (node as HTMLDialogElement).scrollTop = node.scrollHeight;
    });
  }
  const info = await page.locator("#journal-continue").evaluate((node) => {
    const el = node as HTMLButtonElement;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      text: el.textContent?.trim(),
      bottom: rect.bottom,
      top: rect.top,
      height: rect.height,
      position: style.position,
      viewportH: window.innerHeight,
      parentPosition: getComputedStyle(el.closest(".wreck-footer") as HTMLElement).position,
    };
  });
  expect(info.text).toBe("Continue Voyage");
  expect(info.height).toBeGreaterThan(20);
  expect(info.top).toBeGreaterThanOrEqual(0);
  expect(info.bottom).toBeLessThanOrEqual(info.viewportH - 8);
  expect(info.parentPosition).toBe(expectedPosition);
}

test.describe("Realm Request Brief", () => {
  test("shows after Survey with exposed step, real disabled tickets, and stacked placement", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await departNormal(page);
    await setFuel(page, 50);
    await expect(page.locator("#stat-sector")).toHaveText("Waypoint 1");
    await page.locator("#btn-travel").click();
    await expect(page.locator("#stat-sector")).toHaveText("Waypoint 2");
    await expect(page.locator("#btn-explore")).toBeEnabled();
    await page.locator("#btn-explore").click();

    const slot = page.locator("#brief-slot");
    await expect(slot).toHaveAttribute("aria-live", "polite");
    await expect(slot.locator(".brief")).toBeVisible();
    await expect(slot.getByRole("heading", { name: "Realm Request" })).toBeVisible();
    await expect(slot.locator(".brief-kicker")).toContainText("Supply Site · Supply");
    expect(await slot.locator(".brief-kicker").innerText()).not.toContain("supply");
    const clue = slot.locator(".trait-glyph");
    await expect(clue).toBeVisible();
    await expect(clue).toHaveAttribute("aria-label", /^Clue: /);
    await expect(slot.locator(".brief-problem")).not.toBeEmpty();
    await expect(slot.locator(".trait-chip")).toHaveCount(0);
    const clueTrait = await clue.getAttribute("data-trait");
    expect(clueTrait).toBeTruthy();
    // The clue is a glyph mark, not written hint text.
    expect((await slot.innerText()).toLowerCase()).not.toContain((clueTrait ?? "").toLowerCase());
    const step = slot.locator(".brief-step");
    await expect(step).toBeVisible();
    await expect(step).toHaveText("1");
    expect(
      await step.evaluate(
        (node) =>
          !node.closest('[aria-hidden="true"]') && node.getAttribute("aria-hidden") === null,
      ),
    ).toBe(true);

    // Locked tickets remain real disabled buttons, and nothing uses opacity as state.
    const tickets = page.locator("#encounter-choices button.action-ticket");
    expect(await tickets.count()).toBeGreaterThan(0);
    const ticketInfo = await tickets.evaluateAll((nodes) =>
      nodes.map((node) => ({
        tag: node.tagName,
        disabled: (node as HTMLButtonElement).disabled,
        opacity: getComputedStyle(node).opacity,
        actId: node.getAttribute("data-act-id"),
      })),
    );
    expect(ticketInfo.every((t) => t.tag === "BUTTON")).toBe(true);
    expect(ticketInfo.some((t) => t.disabled)).toBe(true);
    expect(ticketInfo.every((t) => t.opacity === "1")).toBe(true);
    const drill = page.locator('#encounter-choices button[data-act-id="res_drill"]');
    await expect(drill).toBeDisabled();
    expect(await drill.evaluate((node) => node.tagName)).toBe("BUTTON");
    const briefOpacity = await slot.locator(".brief").evaluate((node) => {
      const nodes = [node, ...node.querySelectorAll("*")];
      return nodes.map((n) => getComputedStyle(n).opacity);
    });
    expect(briefOpacity.every((value) => value === "1")).toBe(true);

    // Every ticket carries a visual trait mark; exactly one matches the Brief glyph.
    const marks = await page.locator("#encounter-choices .action-trait").evaluateAll((nodes) =>
      nodes.map((node) => ({
        trait: (node as HTMLElement).dataset.trait ?? "",
        glyph: node.textContent ?? "",
        label: node.getAttribute("aria-label") ?? "",
      })),
    );
    expect(marks.length).toBeGreaterThan(0);
    const matching = marks.filter((mark) => mark.trait === clueTrait);
    expect(matching).toHaveLength(1);
    expect(matching[0]?.glyph).toBe(await clue.textContent());
    expect(matching[0]?.label).toMatch(/^Trait: /);

    // Wide pane: Brief stacks above the tickets (never squeezed side by side).
    const wide = await page.evaluate(() => {
      const brief = document.querySelector("#brief-slot .brief")!.getBoundingClientRect();
      const choices = document.querySelector("#encounter-choices")!.getBoundingClientRect();
      return { brief, choices };
    });
    expect(wide.brief.bottom).toBeLessThanOrEqual(wide.choices.top + 2);
    expect(Math.abs(wide.brief.left - wide.choices.left)).toBeLessThanOrEqual(2);
    expect(Math.abs(wide.brief.width - wide.choices.width)).toBeLessThanOrEqual(2);
    await page.screenshot({ path: "artifacts/prototype-proof/brief-wide.png" });

    // Mid pane (the reported phone width): still stacked, tickets full width.
    await page.setViewportSize({ width: 452, height: 900 });
    await page.locator("#tab-bridge").click();
    await expect(page.locator("#tab-bridge")).toHaveClass(/active/);
    await page.waitForFunction(() => {
      const pane = document.getElementById("pane-bridge")?.getBoundingClientRect();
      return !!pane && pane.left >= -1 && pane.right <= window.innerWidth + 1;
    });
    const phone = await page.evaluate(() => {
      const brief = document.querySelector("#brief-slot .brief")!.getBoundingClientRect();
      const choices = document.querySelector("#encounter-choices")!.getBoundingClientRect();
      const ticket = document
        .querySelector("#encounter-choices button.action-ticket")!
        .getBoundingClientRect();
      return { brief, choices, ticket };
    });
    expect(phone.brief.bottom).toBeLessThanOrEqual(phone.choices.top + 2);
    expect(Math.abs(phone.brief.left - phone.choices.left)).toBeLessThanOrEqual(2);
    expect(phone.ticket.width).toBeGreaterThanOrEqual(380);
    await page.screenshot({ path: "artifacts/prototype-proof/brief-phone.png" });

    // Narrow pane: Brief stacks above the tickets.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#tab-bridge").click();
    await expect(page.locator("#tab-bridge")).toHaveClass(/active/);
    await page.waitForFunction(() => {
      const pane = document.getElementById("pane-bridge")?.getBoundingClientRect();
      return !!pane && pane.left >= -1 && pane.right <= window.innerWidth + 1;
    });
    const narrow = await page.evaluate(() => {
      const brief = document.querySelector("#brief-slot .brief")!.getBoundingClientRect();
      const choices = document.querySelector("#encounter-choices")!.getBoundingClientRect();
      return { brief, choices };
    });
    expect(narrow.brief.bottom).toBeLessThanOrEqual(narrow.choices.top + 2);
    expect(Math.abs(narrow.brief.left - narrow.choices.left)).toBeLessThanOrEqual(2);
    await page.screenshot({ path: "artifacts/prototype-proof/brief-narrow.png" });
  });
});

test.describe("Voyage Journal", () => {
  test("opens on real Hub arrival, traps focus, closes with Continue, and never calls terminal paths", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await departNormal(page);
    await setFuel(page, 50);
    await expect(page.locator("#stat-sector")).toHaveText("Waypoint 1");
    const recordsBefore = await page.evaluate(() => localStorage.getItem("rift.records"));
    await spyTerminalCalls(page);
    for (let waypoint = 2; waypoint <= 5; waypoint++) await jumpToWaypoint(page, waypoint);

    const screen = page.locator("#journal-dialog");
    await expect(screen).toBeVisible();
    await expect(screen).toHaveAttribute("aria-labelledby", "journal-title");
    await expect(screen).toHaveAttribute("aria-describedby", "journal-cause chapter-close");
    await expect(screen).not.toHaveAttribute("role");
    await expect(screen).not.toHaveAttribute("aria-modal");
    expect(await screen.evaluate((node) => (node as HTMLDialogElement).matches(":modal"))).toBe(
      true,
    );
    expect(
      await screen.evaluate((node) => {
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
    await expect(page.locator("#wreck-screen")).toBeHidden();
    await expect(page.locator("#journal-title")).toHaveText(JOURNAL_TITLE);
    await expect(page.locator("#journal-kicker")).toContainText("VOYAGE JOURNAL");
    await expect(page.locator("#journal-kicker")).not.toContainText("CHAPTER SUMMARY");
    await expect(page.locator("#journal-dialog #wreck-stamp")).toHaveCount(0);
    await expect(page.locator("#journal-dialog #wreck-ledger")).toHaveCount(0);
    await expect(page.locator("#chapter-ledger")).toBeVisible();
    await expect(page.locator("#journal-decor")).toBeVisible();
    await expect(page.locator("#journal-nav")).toBeVisible();
    await expect(page.locator("#journal-chapter")).toHaveText("Chapter 1");
    const chapterA11y = await page.locator("#journal-chapter").evaluate((node) => ({
      text: node.textContent,
      ariaHiddenAncestor: node.closest('[aria-hidden="true"]') !== null,
      inertAncestor: node.closest("[inert]") !== null,
      display: getComputedStyle(node).display,
    }));
    expect(chapterA11y).toEqual({
      text: "Chapter 1",
      ariaHiddenAncestor: false,
      inertAncestor: false,
      display: "block",
    });
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 1");
    await expect(page.locator("#journal-prev")).toBeDisabled();
    await expect(page.locator("#journal-next")).toBeDisabled();
    await expect(page.locator('#chapter-ledger [data-row="steps"] dd')).toHaveText("0 of 3");
    const rows = await readJournalRows(page);
    expect(rows["problem"] ?? "").toMatch(JOURNAL_TAG);
    expect(rows["waypoint"] ?? "").toMatch(/^Waypoint \d+$/);
    expect(rows["difficulty"] ?? "").toBe("Standard");
    await expect(page.locator("#journal-page-left .scrapbook-diorama img")).toHaveCount(1);
    const journalArt = await page
      .locator("#journal-page-left .scrapbook-diorama img")
      .evaluate((node) => {
        const host = node.closest<HTMLElement>(".scrapbook-diorama")!;
        return {
          src: node.getAttribute("src") ?? "",
          alt: node.getAttribute("alt"),
          realm: host.closest(".scrapbook-page--left")!.querySelector("[data-journal-photo-realm]")
            ?.textContent,
          fallbackDisplay: getComputedStyle(
            host.querySelector<HTMLElement>(".scrapbook-diorama-fallback")!,
          ).display,
          ariaHidden: host.closest('[aria-hidden="true"]') !== null,
        };
      });
    expect(journalArt.src).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(journalArt.alt).toBe("");
    expect(journalArt.realm).toBe(rows["realm"]);
    expect(journalArt.fallbackDisplay).toBe("none");
    expect(journalArt.ariaHidden).toBe(true);
    await expectFullText(page, "#journal-cause", CHAPTER_PREMISE);
    await expectFullText(page, "#chapter-close", CLOSE_UNRESOLVED);
    const copy = await screen.innerText();
    expect(copy).not.toMatch(/VOYAGE CLOSED/);
    expect(copy).not.toMatch(/\bDEAD\b|\bSTRANDED\b/);
    expect(copy).not.toMatch(/NEW BEST/);
    expect(copy).not.toContain("CHAPTER SUMMARY");
    expect(
      await page.locator("#game-container").evaluate((node) => (node as HTMLElement).inert),
    ).toBe(false);
    await expectContinueInView(page);

    // Native modal focus starts on Continue; Tab can reach browser chrome but
    // never the inert game behind the dialog.
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("journal-continue");
    const tabStates: Array<{ id: string; inDialog: boolean; inBackground: boolean }> = [];
    for (const key of ["Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      tabStates.push(
        await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          return {
            id: active?.id ?? "",
            inDialog: Boolean(active?.closest("#journal-dialog")),
            inBackground: Boolean(active?.closest("#game-container")),
          };
        }),
      );
    }
    expect(tabStates.every((state) => !state.inBackground)).toBe(true);
    await page.evaluate(() => document.getElementById("btn-explore")?.focus());
    expect(
      await page.evaluate(() => {
        const active = document.activeElement as HTMLElement | null;
        return {
          id: active?.id ?? "",
          inBackground: Boolean(active?.closest("#game-container")),
        };
      }),
    ).toMatchObject({ id: "journal-continue", inBackground: false });

    await page.locator("#journal-continue").click();
    await expect(screen).toBeHidden();
    await expect(page.locator("#game-container")).not.toHaveAttribute("inert", "");
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.getPhase())).toBe(
      "IDLE",
    );
    expect(
      await page.evaluate(() => (window as DebugWindow).__rift?.voyage.getSnapshot().dimId),
    ).toBe("hub");
    expect(
      await page.evaluate(
        () => (window as DebugWindow).__rift?.voyage.getSnapshot().journal.length ?? -1,
      ),
    ).toBe(1);
    const focused = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      return {
        id: active?.id ?? "",
        inHub: !!active?.closest("#pane-bridge"),
        inWreck: !!active?.closest("#wreck-screen"),
        inJournal: !!active?.closest("#journal-dialog"),
      };
    });
    expect(focused.inWreck).toBe(false);
    expect(focused.inJournal).toBe(false);
    expect(focused.inHub).toBe(true);
    expect(await terminalCalls(page)).toEqual([]);
    // recordVoyage writes rift.records only on the terminal wreck path.
    expect(await page.evaluate(() => localStorage.getItem("rift.records"))).toBe(recordsBefore);
    await page.locator("#tab-manual").click();
    await expect(page.locator("#btn-open-journal")).toBeEnabled();
    await expect(page.locator("#btn-open-journal")).toHaveText("Open Journal");
  });

  test("waits for the jump to finish before opening the journal page", async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await departNormal(page);
    await setFuel(page, 50);
    await page.evaluate(() => {
      const win = window as DebugWindow & { __summaryDuringJumping?: boolean };
      win.__summaryDuringJumping = false;
      const tick = (): void => {
        const phase = win.__rift?.voyage.getPhase();
        const dialog = document.getElementById("journal-dialog") as HTMLDialogElement | null;
        if (phase === "JUMPING" && dialog?.open) win.__summaryDuringJumping = true;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    for (let waypoint = 2; waypoint <= 5; waypoint++) await jumpToWaypoint(page, waypoint);
    const dialog = page.locator("#journal-dialog");
    await expect(dialog).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as DebugWindow & { __summaryDuringJumping?: boolean }).__summaryDuringJumping,
      ),
    ).toBe(false);
  });

  test("keeps a pending chapter summary when Manual Journal opens during the Hub jump", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    // Reduced motion keeps the jump timers but drops the pointer-blocking FX
    // canvas and shake, so the Manual tab stays clickable mid-jump.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await departNormal(page);
    await setFuel(page, 100);
    const dialog = page.locator("#journal-dialog");
    // First chapter closes at waypoint 5 so Manual Journal has a page to open.
    for (let waypoint = 2; waypoint <= 5; waypoint++) await jumpToWaypoint(page, waypoint);
    await expect(dialog).toBeVisible();
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 1");
    await closeJournalWithContinue(page);

    // Jump 6..9, then open the journal manually while jumping to the Hub at 10.
    for (let waypoint = 6; waypoint <= 9; waypoint++) await jumpToWaypoint(page, waypoint);
    await page.locator("#btn-travel").click();
    await page.waitForFunction(
      () => (window as DebugWindow).__rift?.voyage.getPhase() === "JUMPING",
    );
    await page.locator("#tab-manual").click();
    await page.locator("#btn-open-journal").click();
    await expect(dialog).toBeVisible();
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 1");
    // Wait for the jump's landing phase while the manual journal stays open.
    await page.waitForFunction(() => (window as DebugWindow).__rift?.voyage.getPhase() === "IDLE");
    expect(
      await page.evaluate(
        () => (window as DebugWindow).__rift?.voyage.getSnapshot().journal.length,
      ),
    ).toBe(2);

    // Closing the manual journal must surface the queued chapter page, not drop it.
    await page.locator("#journal-continue").click();
    await expect(dialog).toBeVisible();
    await expect(page.locator("#journal-page")).toHaveText("Page 2 of 2");
    await expect(page.locator("#journal-chapter")).toHaveText("Chapter 2");
    await page.locator("#journal-continue").click();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => (window as DebugWindow).__rift?.voyage.getPhase())).toBe(
      "IDLE",
    );
  });

  test("terminal wreck supersedes an open journal page", async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await departNormal(page);
    await openSyntheticChapter(page);
    const dialog = page.locator("#journal-dialog");
    const wreck = page.locator("#wreck-screen");
    await expect(dialog).toBeVisible();
    await expect(page.locator("#journal-decor")).toBeVisible();
    await expect(page.locator("#journal-nav")).toBeVisible();
    // A plugin-style Hull grant kills the conductor while the journal dialog is open.
    await page.evaluate(() => {
      const app = (window as DebugWindow).__rift;
      app?.voyage.adjustResource("hull", -100);
      app?.engine.notePluginMutation();
    });
    await expect(wreck).toBeVisible();
    await expect(wreck).toHaveAttribute("data-mode", "wreck");
    await expect(dialog).toBeHidden();
    await expect(page.locator("#wreck-title")).toHaveText("TRAIN WRECKED");
    await expect(page.locator("#btn-new-voyage")).toBeVisible();
    await expect(page.locator("#journal-decor")).toBeHidden();
    await expect(page.locator("#journal-nav")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(wreck).toBeVisible();
    await expect(page.locator("#game-container")).toHaveAttribute("inert", "");
  });

  test("scrapbook layout holds at wide, mid, narrow, compact height, and reduced motion", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await departNormal(page);
    await spyTerminalCalls(page);

    // Wide (>=601): all journal rows visible, full prose, sticky Continue.
    await openSyntheticChapter(page);
    await expect(page.locator("#journal-title")).toHaveText(JOURNAL_TITLE);
    await expect(page.locator("#journal-kicker")).toContainText("VOYAGE JOURNAL");
    await expect(page.locator("#journal-decor")).toBeVisible();
    await expect(page.locator("#journal-chapter")).toHaveText("Chapter 1");
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 1");
    await expect(page.locator("#journal-nav")).toBeVisible();
    await expect(page.locator('#chapter-ledger [data-row="difficulty"]')).toBeVisible();
    await expect(page.locator('#chapter-ledger [data-row="problem"]')).toBeVisible();
    await expect(page.locator('#chapter-ledger [data-row="realm"]')).toBeVisible();
    await expect(page.locator('#chapter-ledger [data-row="problem"] dd')).toHaveText(JOURNAL_TAG);
    expect(await journalAnimationName(page)).toBe("scrapbook-enter");
    const book = await page.evaluate(() => {
      const panel = document.getElementById("journal-panel")!;
      const left = document.querySelector<HTMLElement>(".scrapbook-page--left")!;
      const right = document.querySelector<HTMLElement>(".scrapbook-page--right")!;
      const spine = document.querySelector<HTMLElement>(".scrapbook-spine")!;
      const leftRect = left.getBoundingClientRect();
      const rightRect = right.getBoundingClientRect();
      const spineRect = spine.getBoundingClientRect();
      const photo = document.querySelector<HTMLElement>(".scrapbook-photo")!;
      return {
        columns: getComputedStyle(panel).gridTemplateColumns.split(" ").length,
        leftWidth: leftRect.width,
        rightWidth: rightRect.width,
        pageGap: rightRect.left - leftRect.right,
        spineCenter: spineRect.left + spineRect.width / 2,
        seam: (leftRect.right + rightRect.left) / 2,
        spineDisplay: getComputedStyle(spine).display,
        ringCount: spine.children.length,
        leftBackground: getComputedStyle(left).backgroundImage,
        rightBackground: getComputedStyle(right).backgroundImage,
        panelShadow: getComputedStyle(panel).boxShadow,
        leftRadius: getComputedStyle(left).borderRadius,
        rightRadius: getComputedStyle(right).borderRadius,
        photoWidth: photo.getBoundingClientRect().width,
      };
    });
    expect(book.columns).toBe(2);
    expect(book.leftWidth).toBeCloseTo(book.rightWidth, 0);
    expect(book.pageGap).toBeCloseTo(0, 0);
    expect(Math.abs(book.spineCenter - book.seam)).toBeLessThan(2);
    expect(book.spineDisplay).toBe("flex");
    expect(book.ringCount).toBe(7);
    expect(book.leftBackground).not.toBe(book.rightBackground);
    expect(book.panelShadow).not.toBe("none");
    expect(book.leftRadius).not.toBe(book.rightRadius);
    expect(book.photoWidth).toBeGreaterThan(120);
    await expectFullText(page, "#journal-cause", CHAPTER_PREMISE);
    await expectFullText(page, "#chapter-close", CLOSE_UNRESOLVED);
    await expectContinueInView(page);
    await expectNoHorizontalOverflow(page);
    await settleJournalAnimation(page);
    await expect(page.locator("#journal-page-left .scrapbook-diorama img")).toHaveCount(1);
    await page.screenshot({ path: "artifacts/prototype-proof/journal-wide.png" });
    await page.keyboard.press("Escape");
    await expect(page.locator("#journal-dialog")).toBeHidden();
    await expect
      .poll(async () =>
        page.evaluate(() =>
          Boolean((document.activeElement as HTMLElement | null)?.closest("#pane-bridge")),
        ),
      )
      .toBe(true);

    // Mid width 452: single-column rows, nothing overflowing.
    await page.setViewportSize({ width: 452, height: 900 });
    await openSyntheticChapter(page);
    await expect(page.locator('#chapter-ledger [data-row="difficulty"]')).toBeVisible();
    expect(
      await page
        .locator('#chapter-ledger [data-row="waypoint"]')
        .evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length),
    ).toBe(1);
    await expectFullText(page, "#journal-cause", CHAPTER_PREMISE);
    await expectFullText(page, "#chapter-close", CLOSE_UNRESOLVED);
    await expectContinueInView(page, "static");
    await expectNoHorizontalOverflow(page);
    await settleJournalAnimation(page);
    await page.screenshot({ path: "artifacts/prototype-proof/journal-mid.png" });
    await page.keyboard.press("Escape");
    await expect(page.locator("#journal-dialog")).toBeHidden();

    // Narrow (<=600 width) at 844 height: single-column rows, nothing cut.
    await page.setViewportSize({ width: 390, height: 844 });
    await openSyntheticChapter(page);
    await expect(page.locator('#chapter-ledger [data-row="difficulty"]')).toBeVisible();
    expect(
      await page
        .locator('#chapter-ledger [data-row="waypoint"]')
        .evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length),
    ).toBe(1);
    await expectFullText(page, "#journal-cause", CHAPTER_PREMISE);
    await expectFullText(page, "#chapter-close", CLOSE_UNRESOLVED);
    await expectContinueInView(page, "static");
    await expectNoHorizontalOverflow(page);
    await settleJournalAnimation(page);
    const stacked = await page.evaluate(() => {
      const left = document.querySelector<HTMLElement>(".scrapbook-page--left")!;
      const right = document.querySelector<HTMLElement>(".scrapbook-page--right")!;
      const spine = document.querySelector<HTMLElement>(".scrapbook-spine")!;
      const panel = document.getElementById("journal-panel")!;
      const leftRect = left.getBoundingClientRect();
      const rightRect = right.getBoundingClientRect();
      const spineRect = spine.getBoundingClientRect();
      return {
        columns: getComputedStyle(panel).gridTemplateColumns.split(" ").length,
        leftWidth: leftRect.width,
        rightWidth: rightRect.width,
        leftBottom: leftRect.bottom,
        rightTop: rightRect.top,
        spineTop: spineRect.top,
        spineBottom: spineRect.bottom,
        spinePosition: getComputedStyle(spine).position,
      };
    });
    expect(stacked.columns).toBe(1);
    expect(stacked.leftWidth).toBeCloseTo(stacked.rightWidth, 0);
    expect(stacked.leftBottom).toBeCloseTo(stacked.rightTop, 0);
    expect(stacked.spinePosition).toBe("relative");
    expect(stacked.spineTop).toBeLessThanOrEqual(stacked.rightTop);
    expect(stacked.spineBottom).toBeGreaterThanOrEqual(stacked.leftBottom);
    await page.screenshot({ path: "artifacts/prototype-proof/journal-narrow.png" });
    await page.locator("#journal-continue").click();
    await expect(page.locator("#journal-dialog")).toBeHidden();

    // 601px height: compaction has not begun yet.
    await page.setViewportSize({ width: 390, height: 601 });
    await openSyntheticChapter(page);
    await expect(page.locator('#chapter-ledger [data-row="difficulty"]')).toBeVisible();
    await expect(page.locator('#chapter-ledger [data-row="problem"]')).toBeVisible();
    await expect(page.locator('#chapter-ledger [data-row="realm"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#journal-dialog")).toBeHidden();

    // <=600px height: compact cut order hides Difficulty -> Problem -> Realm only.
    await page.setViewportSize({ width: 390, height: 560 });
    await openSyntheticChapter(page);
    await expect(page.locator('#chapter-ledger [data-row="difficulty"]')).toBeHidden();
    await expect(page.locator('#chapter-ledger [data-row="problem"]')).toBeHidden();
    await expect(page.locator('#chapter-ledger [data-row="realm"]')).toBeHidden();
    await expect(page.locator('#chapter-ledger [data-row="waypoint"]')).toBeVisible();
    await expect(page.locator('#chapter-ledger [data-row="steps"]')).toBeVisible();
    await expect(page.locator("#journal-nav")).toBeVisible();
    await expect(page.locator("#journal-page")).toBeVisible();
    await expectFullText(page, "#journal-cause", CHAPTER_PREMISE);
    await expectFullText(page, "#chapter-close", CLOSE_UNRESOLVED);
    await expectContinueInView(page, "static");
    await expectNoHorizontalOverflow(page);
    await settleJournalAnimation(page);
    await page.screenshot({ path: "artifacts/prototype-proof/journal-short.png" });
    await page.keyboard.press("Escape");
    await expect(page.locator("#journal-dialog")).toBeHidden();

    // Resolved close wording is also full and unclipped.
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.evaluate(() => {
      (window as DebugWindow).__rift?.voyage.hooks.onChapterClose?.({
        problemTag: "beasts",
        stepsTotal: 2,
        stepsResolved: 2,
        lastNodeId: "hunt",
        lastTrait: "solitude",
      });
    });
    await expect(page.locator("#journal-dialog")).toBeVisible();
    await expectFullText(page, "#chapter-close", CLOSE_RESOLVED);
    await page.keyboard.press("Escape");
    await expect(page.locator("#journal-dialog")).toBeHidden();

    // Reduced motion: page-turn animation is not declared at all.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openSyntheticChapter(page);
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 1");
    const motion = await page.locator("#journal-continue").evaluate((node) => {
      const style = getComputedStyle(node);
      const panel = getComputedStyle(node.closest(".wreck-panel") as HTMLElement);
      return {
        buttonTransition: parseFloat(style.transitionDuration) || 0,
        buttonAnimation: style.animationName,
        panelAnimation: panel.animationName,
        leafCount: document.querySelectorAll("#journal-dialog .scrapbook-leaf").length,
      };
    });
    // Non-motion transitions stay enabled; page animations do not run.
    expect(motion.buttonTransition).toBeGreaterThan(0);
    expect(motion.buttonAnimation).toBe("none");
    expect(motion.panelAnimation).toBe("none");
    expect(motion.leafCount).toBe(0);
    await expectFullText(page, "#journal-cause", CHAPTER_PREMISE);
    await expectFullText(page, "#chapter-close", CLOSE_UNRESOLVED);
    await expect(page.locator("#journal-nav")).toBeVisible();
    await page.screenshot({ path: "artifacts/prototype-proof/journal-reduced-motion.png" });

    expect(await terminalCalls(page)).toEqual([]);
  });

  test("keeps pages per Voyage, paginates by button and arrow, reopens from Manual, and restores after reload", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await departNormal(page);
    await spyTerminalCalls(page);
    await setFuel(page, 50);
    const screen = page.locator("#journal-dialog");
    await page.locator("#tab-manual").click();
    await expect(page.locator("#btn-open-journal")).toBeEnabled();
    await expect(page.locator("#btn-open-journal")).toHaveText("Open Journal");
    await page.locator("#btn-open-journal").click();
    await expect(screen).toBeVisible();
    await expect(page.locator("#journal-title")).toHaveText(JOURNAL_TITLE);
    await expect(page.locator("#journal-cause")).toHaveText("No chapters recorded yet.");
    await expect(page.locator("#chapter-close")).toHaveText(
      "Close a Hub-to-Hub leg to press the first page.",
    );
    await expect(page.locator("#chapter-ledger")).toBeHidden();
    await expect(page.locator("#journal-nav")).toBeHidden();
    await expect(page.locator("#journal-chapter")).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("journal-continue");
    await settleJournalAnimation(page);
    await page.screenshot({ path: "artifacts/prototype-proof/journal-empty.png" });
    await closeJournalWithContinue(page);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("btn-open-journal");
    await page.locator("#tab-bridge").click();

    for (let waypoint = 2; waypoint <= 5; waypoint++) await jumpToWaypoint(page, waypoint);
    await expect(screen).toBeVisible();
    await expect(page.locator("#journal-title")).toHaveText(JOURNAL_TITLE);
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 1");
    await expect(page.locator("#journal-chapter")).toHaveText("Chapter 1");
    expect(await journalAnimationName(page)).toBe("scrapbook-enter");
    const firstPage = await readJournalRows(page);
    await expect(page.locator("#journal-page-left .scrapbook-diorama img")).toHaveCount(1);
    const firstArt = await page
      .locator("#journal-page-left .scrapbook-diorama img")
      .evaluate((node) => ({
        src: node.getAttribute("src") ?? "",
        realm: document.querySelector("[data-journal-photo-realm]")?.textContent,
      }));
    expect(firstArt.src).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(firstArt.realm).toBe(firstPage["realm"]);
    const firstWaypoint = firstPage["waypoint"];
    await expectContinueInView(page);

    const savedFirst = await page.evaluate(() => {
      const raw = localStorage.getItem("rift_rails_auto_save");
      return raw ? (JSON.parse(raw) as { journal?: JournalPageDto[] }).journal : null;
    });
    expect(savedFirst).toHaveLength(1);
    expect(savedFirst?.[0]).toMatchObject({
      chapter: 1,
      waypoint: 5,
      resolved: false,
    });
    expect(savedFirst?.[0]?.realm).toBe(firstPage["realm"]);
    await closeJournalWithContinue(page);

    await setFuel(page, 100);
    for (let waypoint = 6; waypoint <= 10; waypoint++) await jumpToWaypoint(page, waypoint);
    await expect(screen).toBeVisible();
    await expect(page.locator("#journal-page")).toHaveText("Page 2 of 2");
    await expect(page.locator("#journal-chapter")).toHaveText("Chapter 2");
    await expect(page.locator("#journal-prev")).toBeEnabled();
    await expect(page.locator("#journal-next")).toBeDisabled();
    const secondPage = await readJournalRows(page);
    await expect(page.locator("#journal-page-left .scrapbook-diorama img")).toHaveCount(1);
    const secondArt = await page
      .locator("#journal-page-left .scrapbook-diorama img")
      .evaluate((node) => ({
        src: node.getAttribute("src") ?? "",
        realm: document.querySelector("[data-journal-photo-realm]")?.textContent,
      }));
    expect(secondArt.src).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(secondArt.realm).toBe(secondPage["realm"]);
    expect(secondPage["waypoint"]).not.toBe(firstWaypoint);
    expect(secondPage["waypoint"]).toBe("Waypoint 10");

    await page.locator("#journal-prev").click();
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 2");
    await expect(page.locator("#journal-chapter")).toHaveText("Chapter 1");
    expect(await journalAnimationName(page)).toBe("scrapbook-turn-prev");
    const leaf = await page.locator("#journal-dialog .scrapbook-leaf").evaluate((node) => {
      const hold = node.parentElement?.querySelector<HTMLElement>(".scrapbook-hold");
      const cloneContinue = node.querySelector<HTMLButtonElement>(
        ".scrapbook-leaf-face--back .btn-start",
      );
      const baseContinue = document.getElementById("journal-continue");
      const holdContinue = hold?.querySelector<HTMLButtonElement>(".btn-start");
      const controls = [...node.querySelectorAll<HTMLElement>("button, a[href]")];
      return {
        ariaHidden: node.getAttribute("aria-hidden"),
        ids: node.querySelectorAll("[id]").length,
        tabbableControls: controls.filter(
          (control) => control.tabIndex >= 0 && !(control as HTMLButtonElement).disabled,
        ).length,
        inertClones: node.querySelectorAll("[inert]").length,
        backface: getComputedStyle(node.querySelector<HTMLElement>(".scrapbook-leaf-face")!)
          .backfaceVisibility,
        artImages: node.querySelectorAll(".scrapbook-diorama img").length,
        offsetWidth: (node as HTMLElement).offsetWidth,
        originX: parseFloat(getComputedStyle(node).transformOrigin.split(" ")[0] ?? "0"),
        frontText: node.querySelector(".scrapbook-leaf-face--front")?.textContent ?? "",
        backText: node.querySelector(".scrapbook-leaf-face--back")?.textContent ?? "",
        holdClass: hold?.className ?? "",
        holdText: hold?.textContent ?? "",
        continueDisabled: cloneContinue?.disabled,
        continueBackground: cloneContinue ? getComputedStyle(cloneContinue).backgroundColor : "",
        baseContinueBackground: baseContinue ? getComputedStyle(baseContinue).backgroundColor : "",
        holdContinueDisabled: holdContinue?.disabled,
      };
    });
    expect(leaf).toMatchObject({
      ariaHidden: "true",
      ids: 0,
      tabbableControls: 0,
      inertClones: 2,
      backface: "hidden",
      artImages: 1,
      holdClass: "scrapbook-hold scrapbook-hold--right",
      continueDisabled: false,
      holdContinueDisabled: false,
    });
    expect(leaf.continueBackground).toBe(leaf.baseContinueBackground);
    // Previous lifts the old left page around the spine's right edge; its back is the new right page.
    expect(leaf.originX).toBeCloseTo(leaf.offsetWidth, 0);
    expect(leaf.frontText).toContain("Waypoint 10");
    expect(leaf.frontText).toContain("Chapter 2");
    expect(leaf.backText).toContain("Waypoint 5");
    expect(leaf.backText).toContain("Page 1 of 2");
    expect(leaf.holdText).toContain("Waypoint 10");
    expect(leaf.holdText).toContain("Page 2 of 2");
    await settleJournalAnimation(page);
    await expect(page.locator("#journal-dialog .scrapbook-leaf")).toHaveCount(0);
    expect(await readJournalRows(page)).toEqual(firstPage);
    const restoredArt = await page
      .locator("#journal-page-left .scrapbook-diorama img")
      .evaluate((node) => ({
        src: node.getAttribute("src") ?? "",
        realm: document.querySelector("[data-journal-photo-realm]")?.textContent,
      }));
    expect(restoredArt).toEqual(firstArt);
    await expect(page.locator("#journal-prev")).toBeDisabled();
    await expect(page.locator("#journal-next")).toBeEnabled();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("journal-next");

    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#journal-page")).toHaveText("Page 2 of 2");
    expect(await journalAnimationName(page)).toBe("scrapbook-turn-next");
    expect(await readJournalRows(page)).toEqual(secondPage);
    await expect(page.locator("#journal-page-left .scrapbook-diorama img")).toHaveCount(1);
    const nextLeaf = await page.locator("#journal-dialog .scrapbook-leaf").evaluate((node) => {
      const hold = node.parentElement?.querySelector<HTMLElement>(".scrapbook-hold");
      return {
        offsetWidth: (node as HTMLElement).offsetWidth,
        originX: parseFloat(getComputedStyle(node).transformOrigin.split(" ")[0] ?? "0"),
        frontText: node.querySelector(".scrapbook-leaf-face--front")?.textContent ?? "",
        backText: node.querySelector(".scrapbook-leaf-face--back")?.textContent ?? "",
        holdClass: hold?.className ?? "",
        holdText: hold?.textContent ?? "",
      };
    });
    // Next lifts the old right page around the spine's left edge; its back is the new left page.
    expect(nextLeaf.originX).toBeCloseTo(0, 0);
    expect(nextLeaf.offsetWidth).toBeGreaterThan(0);
    expect(nextLeaf.frontText).toContain("Waypoint 5");
    expect(nextLeaf.frontText).toContain("Page 1 of 2");
    expect(nextLeaf.backText).toContain("Waypoint 10");
    expect(nextLeaf.backText).toContain("Chapter 2");
    expect(nextLeaf.holdClass).toBe("scrapbook-hold scrapbook-hold--left");
    expect(nextLeaf.holdText).toContain("Waypoint 5");
    await expect(page.locator("#journal-next")).toBeDisabled();
    await settleJournalAnimation(page);

    // Mobile stacked flip: hinge is the horizontal spine between the pages.
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileLayout = async () =>
      page.locator("#journal-dialog .scrapbook-leaf").evaluate((node) => {
        const panel = document.getElementById("journal-panel")!;
        const left = document.getElementById("journal-page-left")!;
        const right = document.getElementById("journal-page-right")!;
        const hold = node.parentElement?.querySelector<HTMLElement>(".scrapbook-hold");
        const pr = panel.getBoundingClientRect();
        const rel = (el: Element) => {
          const r = el.getBoundingClientRect();
          return {
            left: r.left - pr.left - panel.clientLeft,
            top: r.top - pr.top - panel.clientTop,
            width: r.width,
            height: r.height,
          };
        };
        const overlay = (el: HTMLElement) => ({
          left: parseFloat(el.style.left),
          top: parseFloat(el.style.top),
          width: parseFloat(el.style.width),
          height: parseFloat(el.style.height),
        });
        const style = getComputedStyle(node);
        const [originX, originY] = style.transformOrigin.split(" ").map(parseFloat);
        return {
          animation: style.animationName,
          leaf: overlay(node as HTMLElement),
          hold: hold ? overlay(hold) : null,
          left: rel(left),
          right: rel(right),
          originX,
          originY,
          width: (node as HTMLElement).offsetWidth,
          height: (node as HTMLElement).offsetHeight,
        };
      });

    await page.locator("#journal-prev").click();
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 2");
    const expectBoxClose = (
      actual: { left: number; top: number; width: number; height: number },
      expected: { left: number; top: number; width: number; height: number },
    ): void => {
      expect(actual.left).toBeCloseTo(expected.left, 1);
      expect(actual.top).toBeCloseTo(expected.top, 1);
      expect(actual.width).toBeCloseTo(expected.width, 1);
      expect(actual.height).toBeCloseTo(expected.height, 1);
    };
    const mobilePrev = await mobileLayout();
    expect(mobilePrev.animation).toBe("scrapbook-turn-prev-stack");
    expectBoxClose(mobilePrev.leaf, mobilePrev.left);
    expectBoxClose(mobilePrev.hold!, mobilePrev.right);
    expect(mobilePrev.originX).toBeCloseTo(mobilePrev.width / 2, 0);
    expect(mobilePrev.originY).toBeCloseTo(mobilePrev.height, 0);
    await settleJournalAnimation(page);

    await page.locator("#journal-next").click();
    await expect(page.locator("#journal-page")).toHaveText("Page 2 of 2");
    const mobileNext = await mobileLayout();
    expect(mobileNext.animation).toBe("scrapbook-turn-next-stack");
    expectBoxClose(mobileNext.leaf, mobileNext.right);
    expectBoxClose(mobileNext.hold!, mobileNext.left);
    expect(mobileNext.originX).toBeCloseTo(mobileNext.width / 2, 0);
    expect(mobileNext.originY).toBeCloseTo(0, 0);
    await settleJournalAnimation(page);
    await page.setViewportSize({ width: 1200, height: 800 });

    const tabStops: Array<{ id: string; inDialog: boolean; inBackground: boolean }> = [];
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      tabStops.push(
        await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          return {
            id: active?.id ?? "",
            inDialog: Boolean(active?.closest("#journal-dialog")),
            inBackground: Boolean(active?.closest("#game-container")),
          };
        }),
      );
    }
    expect(tabStops.every((state) => !state.inBackground)).toBe(true);
    expect(tabStops.some((state) => state.id === "journal-continue")).toBe(true);
    expect(
      tabStops.every(
        (state) =>
          state.id === "" ||
          ["journal-continue", "journal-prev", "journal-next"].includes(state.id),
      ),
    ).toBe(true);

    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 2");
    expect(await journalAnimationName(page)).toBe("scrapbook-turn-prev");
    await closeJournalWithContinue(page);

    await page.locator("#tab-manual").click();
    const openJournal = page.locator("#btn-open-journal");
    await expect(openJournal).toBeEnabled();
    await expect(page.locator("#story-journal")).toBeVisible();
    await openJournal.click();
    await expect(screen).toBeVisible();
    await expect(page.locator("#journal-page")).toHaveText("Page 2 of 2");
    await expect(page.locator("#journal-chapter")).toHaveText("Chapter 2");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("journal-continue");
    expect(await screen.evaluate((node) => (node as HTMLDialogElement).matches(":modal"))).toBe(
      true,
    );
    expect(
      await page.locator("#game-container").evaluate((node) => (node as HTMLElement).inert),
    ).toBe(false);
    await expect(page.locator("#journal-prev")).toBeEnabled();
    await page.locator("#journal-prev").click();
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 2");
    expect(await readJournalRows(page)).toEqual(firstPage);
    await page.keyboard.press("Escape");
    await expect(screen).toBeHidden();
    await expect(page.locator("#game-container")).not.toHaveAttribute("inert", "");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("btn-open-journal");
    expect(await terminalCalls(page)).toEqual([]);

    const saved = await page.evaluate(() => {
      const raw = localStorage.getItem("rift_rails_auto_save");
      return raw ? (JSON.parse(raw) as { journal?: JournalPageDto[] }).journal : null;
    });
    expect(saved).toHaveLength(2);
    expect(saved?.map((entry) => entry.chapter)).toEqual([1, 2]);

    await page.reload();
    await expect(page.locator("#btn-ignite")).toBeEnabled({ timeout: 30_000 });
    await page.locator("#btn-ignite").click();
    await expect(page.locator("#start-screen")).toBeHidden({ timeout: 30_000 });
    await expect(page.locator("#game-container")).toBeVisible();
    await page.locator("#tab-manual").click();
    await expect(page.locator("#btn-open-journal")).toBeEnabled();
    await page.locator("#btn-open-journal").click();
    await expect(screen).toBeVisible();
    await expect(page.locator("#journal-page")).toHaveText("Page 2 of 2");
    await expect(page.locator("#journal-chapter")).toHaveText("Chapter 2");
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#journal-page")).toHaveText("Page 1 of 2");
    expect(await readJournalRows(page)).toEqual(firstPage);
    await page.keyboard.press("Escape");
    await expect(screen).toBeHidden();
  });
});
