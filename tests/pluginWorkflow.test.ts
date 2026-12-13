import { beforeEach, describe, expect, it, vi } from "vitest";
import { PluginSettings } from "../src/game/pluginSettings";

const fetchZip = vi.hoisted(() => vi.fn(async () => new ArrayBuffer(8)));

vi.mock("../src/game/pluginRegistry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/game/pluginRegistry")>();
  return { ...actual, fetchVerifiedPluginZip: fetchZip, isEntryCompatible: () => true };
});

import { onboardEntry, verifyEntry } from "../src/ui/pluginWorkflow";
import type { PluginWorkflowDeps } from "../src/ui/pluginWorkflow";
import type { PluginRegistryEntry } from "../src/game/pluginRegistry";

function entry(id: string): PluginRegistryEntry {
  return {
    id,
    name: id,
    version: "1.0.0",
    description: "",
    defaultEnabled: false,
    source: `${id}.zip`,
    sha256: "0".repeat(64),
    bytes: 8,
    minApi: 5,
    permissions: [],
  };
}

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function makeOps(id: string) {
  let active = false;
  let releaseLoad: (() => void) | undefined;
  const loadZip = vi.fn(
    () =>
      new Promise<unknown>((resolve) => {
        releaseLoad = () => {
          active = true;
          resolve({});
        };
      }),
  );
  const settings = new PluginSettings(fakeStorage());
  const ops: PluginWorkflowDeps = {
    mounter: {
      isPluginActive: () => active,
      waitUntilReady: async () => {},
      loadZip,
      disable: () => {},
      waitUntilStopped: async () => {},
    },
    hooks: { onLog: () => {} },
    registryUrl: "registry.json",
    settings,
    setError: () => {},
    onChanged: () => {},
  };
  return {
    ops,
    loadZip,
    settings,
    release: () => releaseLoad?.(),
    id,
  };
}

beforeEach(() => {
  fetchZip.mockClear();
});

describe("plugin workflow concurrency", () => {
  it("verifies a plugin once when two clicks race", async () => {
    const h = makeOps("race-verify");
    const plugin = entry(h.id);
    const [a, b] = await Promise.all([verifyEntry(h.ops, plugin), verifyEntry(h.ops, plugin)]);
    expect(fetchZip).toHaveBeenCalledTimes(1);
    expect([a, b]).toEqual([true, true]);
  });

  it("onboards a plugin once when two clicks race, and ends enabled", async () => {
    const h = makeOps("race-onboard");
    const plugin = entry(h.id);
    await verifyEntry(h.ops, plugin);

    const first = onboardEntry(h.ops, plugin);
    const second = onboardEntry(h.ops, plugin);
    await vi.waitFor(() => expect(h.loadZip).toHaveBeenCalledTimes(1));

    h.release();
    await Promise.all([first, second]);
    expect(h.settings.lifecycleOf(h.id)).toBe("enabled");
    expect(h.settings.stateOf(h.id).reason).toBe("");
  });
});
