import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/**
 * The shop-entry docket must win against the global button rules in
 * style.css: the base button style centers flex items, bolds text and adds
 * margins, and the shared panel rule sets background, border and shadow by
 * ID. Properties the component does not set are inherited silently, and
 * properties it sets can be outranked — both shipped as visual bugs before
 * this spec existed. Assert computed values and geometry, not just text.
 */

async function openMissionBoard(page: Page): Promise<void> {
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#btn-depart").click();
  await page.locator("#btn-explore").click();
  await page.locator('#encounter-choices button[data-act-id="hub_mission"]').click();
  await expect(page.locator("#encounter-choices .shop-entry").first()).toBeVisible();
}

interface Surface {
  bg: string;
  borderColor: string;
  shadow: string;
  alignItems: string;
  justifyContent: string;
  fontWeight: string;
  opacity: string;
}

function surfaceOf(card: import("@playwright/test").Locator): Promise<Surface> {
  return card.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      bg: cs.backgroundColor,
      borderColor: cs.borderTopColor,
      shadow: cs.boxShadow,
      alignItems: cs.alignItems,
      justifyContent: cs.justifyContent,
      fontWeight: cs.fontWeight,
      opacity: cs.opacity,
    };
  });
}

/** Client widths of the content rows, top to bottom. */
function rowWidths(card: import("@playwright/test").Locator): Promise<number[]> {
  return card.evaluate((el) =>
    [".shop-head", ".shop-name", ".shop-fields", ".shop-desc"].map(
      (sel) => el.querySelector(sel)?.clientWidth ?? -1,
    ),
  );
}

const SHEEN = "rgb(247, 238, 215)";
const INK = "rgb(52, 40, 28)";

/** Newer Chromium serializes flex-start as flow-start for justify-content. */
const justifyOf = (s: Surface): string => s.justifyContent.replace("flow-start", "flex-start");

/** Park the mouse off the card and let the global button transition settle. */
async function settle(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
}

test.describe("shop entry docket", () => {
  test("enabled card uses the docket surface with rows justified to the edges", async ({
    page,
  }) => {
    await openMissionBoard(page);
    const card = page.locator("#encounter-choices .shop-entry").first();
    await settle(page);

    const surface = await surfaceOf(card);
    expect(surface.bg).toBe(SHEEN);
    expect(surface.borderColor).toBe(INK);
    expect(surface.shadow).toContain("inset");
    expect(surface.alignItems).toBe("stretch");
    expect(justifyOf(surface)).toBe("flex-start");
    expect(surface.fontWeight).toBe("400");

    const inner = await card.evaluate((el) => el.clientWidth - 24);
    expect(await rowWidths(card)).toEqual([inner, inner, inner, inner]);
  });

  test("locked card keeps the docket surface, washed, with its stamp", async ({ page }) => {
    await openMissionBoard(page);
    const card = page.locator("#encounter-choices .shop-entry:disabled").first();
    await expect(card).toBeVisible();

    const surface = await surfaceOf(card);
    expect(surface.borderColor).toBe(INK);
    expect(surface.shadow).toContain("inset");
    expect(surface.alignItems).toBe("stretch");
    // Washed opaque blend, not 50% opacity over the pane behind it.
    expect(surface.opacity).toBe("1");
    expect(surface.bg).not.toBe(SHEEN);

    const stamp = card.locator(".shop-stamp");
    await expect(stamp).toBeVisible();
    await expect(stamp).toHaveText("Locked");
  });

  test("costs are unsigned, routes show Free and their stop count", async ({ page }) => {
    await openMissionBoard(page);

    const contract = page.locator('[data-mission-id="supply_delivery"]');
    await expect(contract).toContainText("10 / 2 Fuel");
    await expect(contract).not.toContainText("-2 Fuel");
    // Fresh voyage Rep is 0; the repReq 2 contract shows its shortfall as have/need.
    await expect(page.locator("#encounter-choices")).toContainText("0 / 2 Rep");

    const route = page.locator('[data-mission-id="supply_run"]');
    await expect(route).toContainText("Free");
    await expect(route).toContainText("Route · 4 stops");
  });

  test("forge entries carry the docket surface and justified rows", async ({ page }) => {
    await page.goto("/?debug");
    await page.locator("#btn-new-game").click();
    await page.locator("#btn-depart").click();
    await page.locator("#tab-forge").click();

    const forge = page.locator("#btn-forge-engine");
    await expect(forge).toBeVisible();
    await expect(forge).toContainText("0 / 15 Flux");
    await expect(forge).toHaveClass(/shop-entry/);

    const surface = await surfaceOf(forge);
    expect(surface.borderColor).toBe(INK);
    expect(surface.shadow).toContain("inset");
    expect(surface.alignItems).toBe("stretch");
    expect(justifyOf(surface)).toBe("flex-start");
  });
});
