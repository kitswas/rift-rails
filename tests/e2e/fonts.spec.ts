import { expect, test } from "@playwright/test";

const stripQuotes = (value: string): string => value.replace(/["']/g, "");

test("bundles one local font per role with no OS fallback stacks", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);

  const result = await page.evaluate(() => {
    const family = (selector: string): string => {
      const node = document.querySelector<HTMLElement>(selector);
      return node ? getComputedStyle(node).fontFamily : "";
    };
    return {
      loaded: [...document.fonts]
        .filter((face) => face.status === "loaded")
        .map((face) => face.family),
      body: getComputedStyle(document.body).fontFamily,
      title: family("#start-title"),
      kicker: family(".ticket-kicker"),
      hand: family(".tutorial-note"),
    };
  });

  expect(result.body).toBe('"Rift Sans"');
  expect(result.title).toBe('"Rift Serif"');
  expect(result.kicker).toBe('"Rift Mono"');
  expect(result.hand).toBe('"Rift Hand"');
  expect(new Set(result.loaded.map(stripQuotes))).toEqual(
    new Set(["Rift Sans", "Rift Serif", "Rift Mono", "Rift Hand"]),
  );
});

test("artwork browser uses the bundled monospace role", async ({ page }) => {
  await page.goto("/artwork-browser.html");
  await page.evaluate(() => document.fonts.ready);
  const result = await page.evaluate(() => ({
    family: getComputedStyle(document.body).fontFamily,
    loaded: [...document.fonts]
      .filter((face) => face.status === "loaded")
      .map((face) => face.family.replace(/["']/g, "")),
  }));
  expect(result.family).toBe('"Rift Mono"');
  expect(result.loaded).toContain("Rift Mono");
});
