import { expect, test } from "@playwright/test";

function pngSize(body: Uint8Array): { width: number; height: number } {
  const magic = [137, 80, 78, 71, 13, 10, 26, 10];
  expect(Array.from(body.slice(0, 8))).toEqual(magic);
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

test("serves an installable manifest with its icons", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "./manifest.webmanifest",
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    "href",
    "./icons/apple-touch-icon-180.png",
  );

  const response = await request.get("/manifest.webmanifest");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/manifest+json");

  const manifest = await response.json();
  expect(manifest.name).toBe("Rift Rails: The Infinite Express");
  expect(manifest.short_name).toBe("Rift Rails");
  expect(manifest.id).toBe("./");
  expect(manifest.start_url).toBe("./");
  expect(manifest.scope).toBe("./");
  expect(manifest.display).toBe("standalone");
  expect(manifest.prefer_related_applications).toBeUndefined();
  expect(manifest.icons).toHaveLength(3);

  for (const icon of manifest.icons) {
    const iconResponse = await request.get(new URL(icon.src, response.url()).href);
    expect(iconResponse.status()).toBe(200);
    expect(iconResponse.headers()["content-type"]).toContain("image/png");
    const [width, height] = icon.sizes.split("x").map(Number);
    expect(pngSize(new Uint8Array(await iconResponse.body()))).toEqual({ width, height });
  }

  const appleIcon = await request.get("/icons/apple-touch-icon-180.png");
  expect(appleIcon.status()).toBe(200);
  expect(pngSize(new Uint8Array(await appleIcon.body()))).toEqual({ width: 180, height: 180 });
});
