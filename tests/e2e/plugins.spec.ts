import { expect, test } from "@playwright/test";
// @ts-expect-error - @types/node is not installed in this repo
import { readFileSync } from "node:fs";

// Derive from the audited catalog so adding or re-defaulting a plugin never
// breaks this spec for no app reason.
const registry = JSON.parse(
  readFileSync(new URL("../../public/plugins/registry.json", import.meta.url), "utf8"),
) as {
  plugins: {
    id: string;
    name: string;
    version: string;
    defaultEnabled: boolean;
    description: string;
  }[];
};
const REGISTRY_IDS = registry.plugins.map((plugin) => plugin.id);
const ACTIVE_IDS = registry.plugins
  .filter((plugin) => plugin.defaultEnabled)
  .map((plugin) => plugin.id);
const CARGO_IDS = REGISTRY_IDS.filter((id) => id !== "corvus-tutorial");
/** A crate that is not mounted on first run, so its action starts at verify. */
const OPT_IN_ID =
  registry.plugins.find((plugin) => !plugin.defaultEnabled && plugin.id !== "corvus-tutorial")
    ?.id ?? CARGO_IDS[0];

test.describe("plugin smoke", () => {
  test("page loads and start-screen is visible", async ({ page }) => {
    await page.goto("/");
    // Registry is same-origin static JSON; no network mocking needed.
    await expect(page.locator("#start-screen")).toBeVisible();
    await expect(page.locator("#cutscene-overlay")).toBeHidden();
  });

  test("departure manifest shows one crate per cargo plugin", async ({ page }) => {
    await page.goto("/");
    await page.locator("#btn-new-game").click();
    await expect(page.locator("#plugin-crates .crate")).toHaveCount(CARGO_IDS.length);
    for (const id of CARGO_IDS) {
      await expect(page.locator(`#plugin-crates .crate[data-plugin-id="${id}"]`)).toHaveCount(1);
    }
    // Manual install is gone: cargo only comes from the registry.
    await expect(page.locator("#plugin-file")).toHaveCount(0);
  });

  test("a crate is verified before it can be onboarded", async ({ page }) => {
    await page.goto("/");
    await page.locator("#btn-new-game").click();
    const target = OPT_IN_ID;
    await page.locator(`#plugin-crates .crate[data-plugin-id="${target}"]`).click();

    const action = page.locator("#scanner-onboard");
    await expect(action).toHaveText("Download and verify");
    await action.click();
    await expect(action).toHaveText(/Onboard this crate|Offload this crate/);
    await expect(page.locator("#scanner-body")).toContainText("verified");
  });

  test("in-voyage panel is a read-only status list", async ({ page }) => {
    await page.goto("/?debug");
    await page.locator("#btn-new-game").click();
    await page.locator("#enable-tutorial").uncheck();
    await page.locator("#btn-depart").click();
    await expect(page.locator("#game-container")).toBeVisible();

    await page.locator("#tab-settings").click();
    // Cargo is fixed during a voyage: no controls, just status rows.
    await expect(page.locator("#plugin-list input")).toHaveCount(0);
    await expect(page.locator("#plugin-list .plugin-row")).toHaveCount(ACTIVE_IDS.length);
    for (const plugin of registry.plugins.filter((entry) => entry.defaultEnabled)) {
      const row = page.locator(`#plugin-list .plugin-row[data-plugin-id="${plugin.id}"]`);
      await expect(row).toContainText(`${plugin.name} v${plugin.version}`);
      await expect(row).toContainText(`: ${plugin.description}`);
      await expect(row).not.toContainText("- active -");
    }
    const firstActive = registry.plugins.find((plugin) => plugin.defaultEnabled);
    if (firstActive) {
      await page.locator(`#plugin-list .plugin-row[data-plugin-id="${firstActive.id}"]`).click();
      await expect(page.locator("#story-log")).toContainText(firstActive.description);
    }
    await expect(page.locator("#plugin-lock")).toContainText("fixed for this voyage");
  });
});
