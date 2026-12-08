import { expect, test } from "@playwright/test";

test("mute switch slides between volume and muted icons", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto("/?debug");
  await page.locator("#btn-new-game").click();
  await page.locator("#enable-tutorial").uncheck();
  await page.locator("#btn-depart").click();
  await expect(page.locator("#game-container")).toBeVisible();
  await page.locator("#tab-settings").click();

  const muteSwitch = page.locator("#btn-toggle-mute");
  const knobLeft = () =>
    muteSwitch.evaluate((track) => {
      const knob = track.querySelector<HTMLElement>(".mute-knob");
      const k = knob?.getBoundingClientRect();
      const t = track.getBoundingClientRect();
      return {
        offset: (k?.left ?? 0) - t.left,
        width: t.width,
        knobWidth: k?.width,
        knobHeight: k?.height,
      };
    });
  const iconOpacity = (selector: string) =>
    page.locator(selector).evaluate((node) => getComputedStyle(node).opacity);

  await expect(muteSwitch).toHaveAttribute("role", "switch");
  await expect(muteSwitch).toHaveAttribute("aria-checked", "true");
  await expect(muteSwitch).toHaveAttribute("aria-label", "Master audio");
  await expect(muteSwitch).toContainText("Master Audio");
  const labelOffCenter = await muteSwitch.evaluate((track) => {
    const label = track.querySelector<HTMLElement>(".mute-label")?.getBoundingClientRect();
    const t = track.getBoundingClientRect();
    if (!label) return Infinity;
    return Math.abs(label.left + label.width / 2 - (t.left + t.width / 2));
  });
  expect(labelOffCenter).toBeLessThan(2);
  const unmuted = await knobLeft();
  expect(unmuted.offset).toBe(4);
  expect(unmuted.knobWidth).toBe(unmuted.knobHeight);
  expect(await iconOpacity(".mute-icon-on")).toBe("1");
  expect(await iconOpacity(".mute-icon-off")).toBe("0.55");
  await muteSwitch.screenshot({ path: "artifacts/ui-proof/mute-switch-desktop.png" });

  await muteSwitch.click();
  await expect(muteSwitch).toHaveAttribute("aria-checked", "false");
  const mutedWidth = Math.round((await knobLeft()).width);
  await expect.poll(async () => Math.round((await knobLeft()).offset)).toBe(mutedWidth - 38);
  expect(await iconOpacity(".mute-icon-on")).toBe("0.55");
  expect(await iconOpacity(".mute-icon-off")).toBe("1");
  await muteSwitch.screenshot({ path: "artifacts/ui-proof/mute-switch-muted.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await muteSwitch.screenshot({ path: "artifacts/ui-proof/mute-switch-mobile.png" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  const transition = await page
    .locator(".mute-knob")
    .evaluate((node) => getComputedStyle(node).transitionDuration);
  expect(transition).toBe("0s");
  await muteSwitch.screenshot({
    path: "artifacts/ui-proof/mute-switch-reduced-motion.png",
  });
});
