import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { PluginHost } from "../src/game/host";
import { HOST_API_VERSION } from "../src/game/workerProtocol";
import type { HostDeps, StateSnapshot, VoyageLike } from "../src/game/workerProtocol";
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

const PLUGIN_SOURCE = `
const plugin = {
  mount(api) {
    api.on("afterAction", () => { api.grant({ kind: "explore" }); });
  },
  unmount() {},
};
`;

async function makeZip(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify(MANIFEST));
  zip.file("main.js", PLUGIN_SOURCE);
  return zip.generateAsync({ type: "arraybuffer" });
}

describe("worker bridge through the PluginRuntime seam", () => {
  it("runs the real bootstrap and routes a plugin grant to the voyage", async () => {
    const voyage: VoyageLike = {
      getSnapshot: () => ({ ...SNAPSHOT }),
      executeAction: vi.fn(),
      exploreNode: vi.fn(() => true),
      desperateScavenge: vi.fn(() => true),
      state: SNAPSHOT,
    };
    const deps: HostDeps = {
      voyage,
      registry: {
        registerAction: vi.fn(),
        registerNode: vi.fn(),
        registerCutscene: vi.fn(),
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
});
