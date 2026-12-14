import { describe, expect, it } from "vitest";
import { PluginHost } from "../src/game/host";
import { validatePluginRegistry } from "../src/game/pluginRegistry";
import { MAX_PLUGIN_ZIP_BYTES } from "../src/game/policy";
import type { HostDeps, VoyageLike } from "../src/game/workerProtocol";

// The registry may only list what the host can actually mount: both sides read
// the same constant, and these tests pin the boundary from both directions.

function entry(bytes: number) {
  return {
    id: "alpha-plugin",
    name: "Alpha Plugin",
    version: "1.0.0",
    description: "Boundary fixture",
    defaultEnabled: false,
    source: "./alpha.zip",
    sha256: "a".repeat(64),
    bytes,
    minApi: 4,
    permissions: [],
  };
}

function makeHost(): PluginHost {
  const voyage = {
    getSnapshot: () => ({
      phase: "IDLE",
      jumpCount: 1,
      dimId: "hub",
      dimName: "Hub",
      hull: 100,
      fuel: 50,
      flux: 0,
      rep: 0,
      energy: 2,
      engineTier: 0,
      weaponTier: 0,
      module: "None",
      carriage: "None",
      crew: "None",
      isSurveyed: false,
      seenCutscenes: [],
    }),
    getQuote: () => ({
      source: "encounter",
      id: "quote:test",
      label: "Quote Test",
      requirements: [],
      costs: [],
      gains: [],
      failCosts: [],
      odds: null,
      available: true,
    }),
    executeQuote: () => ({ isMenu: false, success: true }),
    exploreNode: () => true,
    desperateScavenge: () => true,
    state: {},
  };
  const deps = {
    blockedGrantPhases: new Set<string>(),
    voyage: voyage as unknown as VoyageLike,
    registry: {
      registerAction: () => {},
      registerNode: () => {},
      registerCutscene: () => {},
      removePlugin: () => {},
    },
    log: () => {},
    events: { on: () => {} },
  } as unknown as HostDeps;
  return new PluginHost(deps);
}

describe("plugin size limits", () => {
  it("lets the registry list exactly what the host can mount", () => {
    expect(
      validatePluginRegistry({ version: 1, plugins: [entry(MAX_PLUGIN_ZIP_BYTES)] }),
    ).not.toBeNull();
    expect(
      validatePluginRegistry({ version: 1, plugins: [entry(MAX_PLUGIN_ZIP_BYTES + 1)] }),
    ).toBeNull();
  });

  it("rejects a zip the host cannot mount at the same boundary", async () => {
    const host = makeHost();
    await expect(host.loadZip(new ArrayBuffer(MAX_PLUGIN_ZIP_BYTES + 1))).rejects.toThrow(
      /too large/,
    );
  });
});
