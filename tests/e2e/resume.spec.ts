import { expect, test } from "@playwright/test";

type DebugHost = {
  restoreHostStorage(storage: Record<string, Record<string, unknown>>): void;
};
type DebugApp = {
  save?: { saveAsync(): Promise<void> };
  host?: DebugHost;
};
type DebugWindow = Window & {
  __rift?: DebugApp;
  __restores?: () => number;
};

test("resumes with a single host-storage restore", async ({ page }) => {
  await page.goto("/?debug");
  await page.evaluate(async () => {
    const app = (window as DebugWindow).__rift;
    await app?.save?.saveAsync();
  });
  await page.reload();
  await expect(page.locator("#btn-ignite")).toBeEnabled();

  await page.evaluate(() => {
    const host = (window as DebugWindow).__rift?.host;
    if (!host) throw new Error("host not exposed");
    const original = host.restoreHostStorage.bind(host);
    let restores = 0;
    host.restoreHostStorage = (storage) => {
      restores += 1;
      original(storage);
    };
    (window as DebugWindow).__restores = () => restores;
  });

  await page.locator("#btn-ignite").click();
  await expect(page.locator("#start-screen")).toBeHidden({ timeout: 30_000 });

  const restores = await page.evaluate(() => (window as DebugWindow).__restores?.() ?? -1);
  expect(restores).toBe(1);
});
