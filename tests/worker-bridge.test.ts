import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { PluginHost } from "../src/game/host";
import { HOST_API_VERSION } from "../src/game/workerProtocol";
import type { HostDeps, StateSnapshot, VoyageLike } from "../src/game/workerProtocol";
import type { ActionQuote } from "../src/game/actionQuote";
import { createInMemoryRuntime } from "./helpers/inMemoryRuntime";

const SNAPSHOT: StateSnapshot = {
  phase: "IDLE",
  jumpCount: 1,
  dimId: "hub",
  dimName: "Scrapyard Outpost",
  hull: 100,
  fuel: 100,
  flux: 0,
  rep: 0,
  energy: 10,
  engineTier: 0,
  weaponTier: 0,
  module: "None",
  carriage: "None",
  crew: "None",
  isSurveyed: false,
  seenCutscenes: [],
};

const MANIFEST = {
  id: "bridge-test",
  name: "Bridge Test",
  version: "1.0.0",
  minApi: HOST_API_VERSION,
  entry: "main.js",
  permissions: ["voyage:explore"],
};

const QUOTE: ActionQuote = {
  source: "encounter",
  id: "bridge-test:trade",
  label: "Trade",
  requirements: [],
  costs: [],
  gains: [],
  failCosts: [],
  odds: null,
  available: true,
};

function makeVoyageLike(): VoyageLike {
  return {
    getSnapshot: () => ({ ...SNAPSHOT }),
    getQuote: vi.fn(() => QUOTE),
    executeQuote: vi.fn(() => ({ isMenu: false as const, success: true })),
    exploreNode: vi.fn(() => true),
    desperateScavenge: vi.fn(() => true),
    adjustResource: vi.fn(),
  };
}

const PLUGIN_SOURCE = `
const plugin = {
  mount(api) {
    api.on("afterAction", () => { api.grant({ kind: "explore" }); });
  },
  unmount() {},
};
`;

async function makeZip(
  manifest: typeof MANIFEST = MANIFEST,
  source: string = PLUGIN_SOURCE,
): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify(manifest));
  zip.file("main.js", source);
  return zip.generateAsync({ type: "arraybuffer" });
}

describe("worker bridge through the PluginRuntime seam", () => {
  it("runs the real bootstrap and routes a plugin grant to the voyage", async () => {
    const voyage = makeVoyageLike();
    const deps: HostDeps = {
      blockedGrantPhases: new Set<string>(),
      voyage,
      registry: {
        registerAction: vi.fn(),
        registerNode: vi.fn(),
        registerCutscene: vi.fn(),
        getAction: () => undefined,
        removePlugin: vi.fn(),
      },
      log: vi.fn(),
      events: { on: vi.fn() },
      createRuntime: createInMemoryRuntime,
    };
    const host = new PluginHost(deps);

    await host.loadZip(await makeZip());
    expect(host.isPluginActive("bridge-test")).toBe(true);

    host.emit("afterAction", {});
    await host.whenIdle();

    expect(voyage.exploreNode).toHaveBeenCalledTimes(1);
  });

  it("guards network globals at call time, not capture time", async () => {
    const calls: unknown[] = [];
    const source = `
const captured = self.fetch;
const plugin = {
  mount(api) {
    try {
      void captured("probe");
      api.log("net-ok");
    } catch (err) {
      api.log("net-blocked:" + (err instanceof Error ? err.message : String(err)));
    }
  },
  unmount() {},
};
`;
    const logsFor = async (permissions: string[]): Promise<string[]> => {
      const logs: string[] = [];
      const host = new PluginHost({
        blockedGrantPhases: new Set<string>(),
        voyage: makeVoyageLike(),
        registry: {
          registerAction: vi.fn(),
          registerNode: vi.fn(),
          registerCutscene: vi.fn(),
          getAction: () => undefined,
          removePlugin: vi.fn(),
        },
        log: (message) => logs.push(message),
        events: { on: vi.fn() },
        createRuntime: (workerSource) =>
          createInMemoryRuntime(workerSource, {
            fetch: (input: unknown) => {
              calls.push(input);
              return Promise.resolve();
            },
          }),
      });
      await host.loadZip(await makeZip({ ...MANIFEST, permissions }, source));
      return logs;
    };

    await logsFor([]);
    expect(calls).toEqual([]);
    const logs = await logsFor(["net:fetch"]);
    expect(calls).toEqual(["probe"]);
    expect(logs.join("\n")).toContain("net-ok");
  });

  it("runs plugin events in arrival order, awaiting each handler chain", async () => {
    const logs: string[] = [];
    const source = `
const plugin = {
  mount(api) {
    api.on("afterJump", async () => {
      api.log("jump-start");
      await Promise.resolve();
      api.log("jump-end");
    });
    api.on("onSave", () => api.log("save"));
  },
  unmount() {},
};
`;
    const host = new PluginHost({
      blockedGrantPhases: new Set<string>(),
      voyage: makeVoyageLike(),
      registry: {
        registerAction: vi.fn(),
        registerNode: vi.fn(),
        registerCutscene: vi.fn(),
        getAction: () => undefined,
        removePlugin: vi.fn(),
      },
      log: (message) => logs.push(message),
      events: { on: vi.fn() },
      createRuntime: createInMemoryRuntime,
    });
    await host.loadZip(await makeZip(MANIFEST, source));

    host.emit("afterJump", {});
    host.emit("onSave", {});
    await host.whenIdle();

    expect(logs).toEqual([
      "plugin loaded: bridge-test (Bridge Test 1.0.0)",
      "[bridge-test] jump-start",
      "[bridge-test] jump-end",
      "[bridge-test] save",
    ]);
  });
});
