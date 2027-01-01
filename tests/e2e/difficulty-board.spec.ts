import { expect, test } from "@playwright/test";

// The three presets shipped on main. The board renders whatever the data holds,
// so a new preset should update this list deliberately.
const PRESETS = ["easy", "normal", "hard"];

test.describe("difficulty board", () => {
  test("lists every preset and remembers the choice", async ({ page }) => {
    await page.goto("/");
    await page.locator("#btn-new-game").click();

    await expect(page.locator("#difficulty-grid .difficulty-card")).toHaveCount(PRESETS.length);
    expect(
      await page
        .locator("#difficulty-grid .difficulty-card")
        .evaluateAll((cards) => cards.map((card) => card.getAttribute("data-preset"))),
    ).toEqual(PRESETS);
    for (const id of PRESETS) {
      await expect(
        page.locator(`#difficulty-grid .difficulty-card[data-preset="${id}"]`),
      ).toHaveCount(1);
    }
    await expect(
      page.locator('#difficulty-grid .difficulty-card[data-preset="normal"]'),
    ).toHaveAttribute("data-selected", "true");
    await expect(
      page.locator('#difficulty-grid .difficulty-card[data-preset="normal"]'),
    ).toContainText("Balanced rules");
    await expect(
      page.locator('#difficulty-grid .difficulty-card[data-preset="easy"]'),
    ).toContainText("Extra Fuel, cheaper Hub");
    await expect(
      page.locator('#difficulty-grid .difficulty-card[data-preset="hard"]'),
    ).toContainText("Scarce Fuel, harsher fights");
    await expect(
      page.locator('#difficulty-grid .difficulty-card[data-preset="hard"]'),
    ).toContainText("Hunt win chance");
    await expect(page.getByRole("radio", { name: "Survival" })).toHaveAccessibleDescription(
      /Hunt win chance: 25 percent lower than Standard/,
    );

    await page.locator('#difficulty-grid .difficulty-card[data-preset="hard"]').click();
    await expect(
      page.locator('#difficulty-grid .difficulty-card[data-preset="hard"]'),
    ).toHaveAttribute("data-selected", "true");
    await expect(page.locator('#difficulty-grid input[value="hard"]')).toBeChecked();
    await expect(page.locator('#difficulty-grid input[value="hard"]:checked')).toHaveCount(1);

    await page.reload();
    await page.locator("#btn-new-game").click();
    await expect(
      page.locator('#difficulty-grid .difficulty-card[data-preset="hard"]'),
    ).toHaveAttribute("data-selected", "true");
    await expect(page.locator('#difficulty-grid input[value="hard"]')).toBeChecked();
  });

  test("keyboard selection carries into the voyage", async ({ page }) => {
    await page.goto("/");
    await page.locator("#btn-new-game").click();

    await page.getByRole("radio", { name: "Standard" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("radio", { name: "Survival" })).toBeChecked();

    await page.locator("#btn-depart").click();
    await expect(page.locator("#stat-fuel")).toHaveText("5");
  });

  test("an unknown stored difficulty falls back to Standard", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("rift.difficulty", "bogus"));
    await page.goto("/");
    await page.locator("#btn-new-game").click();
    await expect(page.getByRole("radio", { name: "Standard" })).toBeChecked();
  });

  test("mobile switch pages between difficulty and cargo", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.goto("/");
    await page.locator("#btn-new-game").click();

    await expect(page.locator("#departure-switch")).toBeVisible();
    await expect(page.locator("#pane-difficulty")).toBeVisible();
    await expect(page.locator("#pane-cargo")).toBeHidden();

    const knobTransform = () =>
      page
        .locator("#departure-switch")
        .evaluate((track) => getComputedStyle(track, "::before").transform);
    const initialKnob = await knobTransform();

    await page.locator("#btn-pane-cargo").click();
    await expect(page.locator("#pane-cargo")).toBeVisible();
    await expect(page.locator("#pane-difficulty")).toBeHidden();
    await expect(page.locator("#btn-pane-cargo")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#btn-pane-difficulty")).toHaveAttribute("aria-pressed", "false");
    await expect.poll(knobTransform).not.toBe(initialKnob);

    // Reopening starts back on Difficulty, focused on the chosen card.
    await page.locator("#btn-back-to-title").click();
    await page.locator("#btn-new-game").click();
    await expect(page.locator("#pane-difficulty")).toBeVisible();
    await expect(page.locator("#pane-cargo")).toBeHidden();
    await expect(page.getByRole("radio", { name: "Standard" })).toBeFocused();
  });

  test("just above the paging breakpoint both panes show and the switch is gone", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 761, height: 900 });
    await page.goto("/");
    await page.locator("#btn-new-game").click();

    await expect(page.locator("#departure-switch")).toBeHidden();
    await expect(page.locator("#pane-difficulty")).toBeVisible();
    await expect(page.locator("#pane-cargo")).toBeVisible();
  });

  test("a horizontal drag switches panes", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.goto("/");
    await page.locator("#btn-new-game").click();

    const box = await page.locator("#pane-difficulty").boundingBox();
    if (!box) throw new Error("difficulty pane is not visible");
    const y = box.y + 30;
    await page.mouse.move(box.x + box.width - 20, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 20, y, { steps: 6 });
    await page.mouse.up();

    await expect(page.locator("#pane-cargo")).toBeVisible();
    await expect(page.locator("#pane-difficulty")).toBeHidden();
  });

  test("resizing across the breakpoint keeps the visible pane coherent", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.goto("/");
    await page.locator("#btn-new-game").click();
    await page.locator("#btn-pane-cargo").click();
    await expect(page.locator("#pane-cargo")).toBeVisible();

    await page.setViewportSize({ width: 900, height: 900 });
    await expect(page.locator("#departure-switch")).toBeHidden();
    await expect(page.locator("#pane-difficulty")).toBeVisible();
    await expect(page.locator("#pane-cargo")).toBeVisible();

    await page.setViewportSize({ width: 480, height: 800 });
    await expect(page.locator("#departure-switch")).toBeVisible();
    await expect(page.locator("#pane-cargo")).toBeVisible();
    await expect(page.locator("#pane-difficulty")).toBeHidden();
  });

  test("hiding a pane on resize hands focus to its switch", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto("/");
    await page.locator("#btn-new-game").click();
    await page.locator("#plugin-crates .crate").first().focus();

    await page.setViewportSize({ width: 480, height: 800 });
    await expect(page.locator("#btn-pane-cargo")).toBeFocused();
  });

  test("a vertical drag does not switch panes", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.goto("/");
    await page.locator("#btn-new-game").click();

    const box = await page.locator("#pane-difficulty").boundingBox();
    if (!box) throw new Error("difficulty pane is not visible");
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(x + 10, box.y + 120, { steps: 6 });
    await page.mouse.up();

    await expect(page.locator("#pane-difficulty")).toBeVisible();
    await expect(page.locator("#pane-cargo")).toBeHidden();
  });
});
