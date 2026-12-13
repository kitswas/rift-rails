import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginRegistry, PluginRegistryEntry } from "../src/game/pluginRegistry";
import { ENABLED_KEY, pluginSettings } from "../src/game/pluginSettings";
import { parseManifest } from "../src/game/manifest";
import { loadRegistryPlugins, readEnabled } from "../src/ui/pluginWorkflow";
import type { PluginMounter } from "../src/ui/pluginWorkflow";

const ZERO_HASH = "0".repeat(64);
const REGISTRY_URL = "http://localhost/plugins/registry.json";

function entry(id: string, defaultEnabled: boolean): PluginRegistryEntry {
  return {
    id,
    name: id,
    version: "1.0.0",
    description: `Test plugin ${id}`,
    defaultEnabled,
    source: `./${id}.zip`,
    sha256: ZERO_HASH,
    bytes: 2048,
    minApi: 5,
    permissions: [],
  };
}

const registry: PluginRegistry = {
  version: 1,
  plugins: [entry("alpha", true), entry("beta", false)],
};

async function makeZip(id: string, permissions: string[] = []): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    "manifest.json",
    JSON.stringify({
      id,
      name: id,
      version: "1.0.0",
      minApi: 5,
      entry: "main.js",
      permissions,
    }),
  );
  zip.file("main.js", "export default { mount(){}, unmount(){} };");
  return zip.generateAsync({ type: "arraybuffer" });
}

function makeHost(): { host: PluginMounter; loaded: string[] } {
  const loaded: string[] = [];
  const host: PluginMounter = {
    isPluginActive: (id: string) => loaded.includes(id),
    waitUntilReady: async () => {},
    loadZip: async (bytes: ArrayBuffer) => {
      const zip = await JSZip.loadAsync(bytes);
      const file = zip.file("manifest.json");
      if (!file) throw new Error("manifest.json missing");
      const manifest = parseManifest(JSON.parse(await file.async("string")) as unknown);
      loaded.push(manifest.id);
      return manifest;
    },
    disable: vi.fn(),
    waitUntilStopped: async () => {},
  };
  return { host, loaded };
}

function stubFetch(buf: ArrayBuffer): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => buf })),
  );
}

function stubDigest(hash: string): void {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hash.slice(i * 2, i * 2 + 2), 16);
  }
  vi.stubGlobal("crypto", { subtle: { digest: async () => bytes.buffer } });
}

describe("loadRegistryPlugins", () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("enables compatible defaults on first run", async () => {
    stubFetch(await makeZip("alpha"));
    stubDigest(ZERO_HASH);
    const { host, loaded } = makeHost();
    const logs: string[] = [];

    expect(
      await loadRegistryPlugins(host, { onLog: (m) => logs.push(m) }, registry, REGISTRY_URL),
    ).toEqual(["alpha"]);
    expect(loaded).toEqual(["alpha"]);
    expect(readEnabled()).toEqual(["alpha"]);
    expect(logs).toEqual([]);
  });

  it("records booted plugins as running", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["boot-running"]));
    stubFetch(await makeZip("boot-running"));
    stubDigest(ZERO_HASH);
    const { host } = makeHost();

    await loadRegistryPlugins(
      host,
      { onLog: () => {} },
      { version: 1, plugins: [entry("boot-running", false)] },
      REGISTRY_URL,
    );

    expect(pluginSettings.lifecycleOf("boot-running")).toBe("ready");
  });

  it("keeps first run pending when a default fails, so it retries", async () => {
    // First boot: the zip is unreachable.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) })),
    );
    const first = makeHost();
    await loadRegistryPlugins(first.host, { onLog: () => {} }, registry, REGISTRY_URL);
    vi.unstubAllGlobals();
    expect(localStorage.getItem(ENABLED_KEY)).toBeNull();

    // Second boot is still a first run and loads the default.
    stubFetch(await makeZip("alpha"));
    stubDigest(ZERO_HASH);
    const second = makeHost();
    expect(
      await loadRegistryPlugins(second.host, { onLog: () => {} }, registry, REGISTRY_URL),
    ).toEqual(["alpha"]);
    expect(readEnabled()).toEqual(["alpha"]);
  });

  it("respects a stored selection on later runs", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["beta"]));
    stubFetch(await makeZip("beta"));
    stubDigest(ZERO_HASH);
    const { host } = makeHost();

    expect(await loadRegistryPlugins(host, { onLog: () => {} }, registry, REGISTRY_URL)).toEqual([
      "beta",
    ]);
    expect(readEnabled()).toEqual(["beta"]);
  });

  it("rejects a hash mismatch and leaves the plugin disabled", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["alpha"]));
    stubFetch(await makeZip("alpha"));
    stubDigest("1".repeat(64));
    const { host, loaded } = makeHost();
    const logs: string[] = [];

    expect(
      await loadRegistryPlugins(host, { onLog: (m) => logs.push(m) }, registry, REGISTRY_URL),
    ).toEqual([]);
    expect(loaded).toEqual([]);
    expect(logs[0]).toContain("sha256 mismatch: alpha");
  });

  it("rejects a zip whose manifest id differs from the registry entry", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["alpha"]));
    stubFetch(await makeZip("other"));
    stubDigest(ZERO_HASH);
    const { host, loaded } = makeHost();
    const logs: string[] = [];

    expect(
      await loadRegistryPlugins(host, { onLog: (m) => logs.push(m) }, registry, REGISTRY_URL),
    ).toEqual([]);
    expect(loaded).toEqual([]);
    expect(logs[0]).toContain("manifest/registry mismatch for alpha: id");
  });

  it("rejects a manifest whose permissions differ from the registry", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["alpha"]));
    stubFetch(await makeZip("alpha", ["*"]));
    stubDigest(ZERO_HASH);
    const { host, loaded } = makeHost();
    const logs: string[] = [];

    expect(
      await loadRegistryPlugins(host, { onLog: (m) => logs.push(m) }, registry, REGISTRY_URL),
    ).toEqual([]);
    expect(loaded).toEqual([]);
    expect(logs[0]).toContain("manifest/registry mismatch for alpha: permissions");
  });
});
