// Characterization of the plugin session: boot, resume, tutorial membership,
// toggle races, failure handling and save membership.
//
// This file pins today's externally visible behavior, not the internals. Two
// known gaps are deliberately NOT pinned as correct:
// - a crashed plugin currently reads as "stopped" in the UI (main.ts maps
//   onChange to markStopped); only the host-level onChange fact is asserted;
// - the boot path never calls markMounted; boot tests assert host membership
//   and the stored list only.
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { GAME_DATA } from "../src/game/data";
import { DifficultyModule } from "../src/game/difficulty";
import { PluginHost } from "../src/game/host";
import { ENABLED_KEY, PluginSettings, pluginSettings } from "../src/game/pluginSettings";
import { fitHostStorage } from "../src/game/pluginStorageBudget";
import { PLUGIN_MOUNT_TIMEOUT_MS, PLUGIN_SHUTDOWN_TIMEOUT_MS } from "../src/game/policy";
import { Registry } from "../src/game/registry";
import { VoyageArchive } from "../src/game/archive";
import type { StorageLike } from "../src/game/archive";
import { SaveSystem } from "../src/game/save";
import { createTutorial, TUTORIAL_PLUGIN_ID } from "../src/game/tutorial";
import { Voyage } from "../src/game/voyage";
import { HOST_API_VERSION, WORKER_MSG } from "../src/game/workerProtocol";
import type {
  HostDeps,
  HostMessage,
  PluginRuntime,
  StateSnapshot,
  VoyageLike,
} from "../src/game/workerProtocol";
import type { PluginRegistry, PluginRegistryEntry } from "../src/game/pluginRegistry";
import {
  applyEnabledPlugins,
  disableEntry,
  loadRegistryPlugins,
  onboardEntry,
  readEnabled,
  verifyEntry,
} from "../src/ui/pluginWorkflow";
import type { PluginMounter, PluginWorkflowDeps } from "../src/ui/pluginWorkflow";
import { createInMemoryRuntime } from "./helpers/inMemoryRuntime";

const ZERO_HASH = "0".repeat(64);
const REGISTRY_URL = "http://localhost/plugins/registry.json";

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

/** One real macrotask turn; used while setTimeout is faked. */
function nextMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    (globalThis as unknown as { setImmediate: (callback: () => void) => void }).setImmediate(
      resolve,
    );
  });
}

function entry(id: string, defaultEnabled = false): PluginRegistryEntry {
  return {
    id,
    name: id,
    version: "1.0.0",
    description: `Test plugin ${id}`,
    defaultEnabled,
    source: `./${id}.zip`,
    sha256: ZERO_HASH,
    bytes: 2048,
    minApi: HOST_API_VERSION,
    permissions: [],
  };
}

async function makeZip(
  id: string,
  source = "const plugin = { mount() {}, unmount() {} };",
): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    "manifest.json",
    JSON.stringify({
      id,
      name: id,
      version: "1.0.0",
      minApi: HOST_API_VERSION,
      entry: "main.js",
      permissions: [],
    }),
  );
  zip.file("main.js", source);
  return zip.generateAsync({ type: "arraybuffer" });
}

function stubRegistryFetch(
  zips: Map<string, ArrayBuffer>,
  failing: ReadonlySet<string> = new Set(),
): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const id = /([^/]+)\.zip$/.exec(String(input))?.[1] ?? "";
      const bytes = zips.get(id);
      if (failing.has(id) || !bytes) {
        return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) };
      }
      return { ok: true, status: 200, arrayBuffer: async () => bytes };
    }),
  );
  vi.stubGlobal("crypto", { subtle: { digest: async () => new Uint8Array(32).buffer } });
}

function makeHost(
  options: {
    createRuntime?: HostDeps["createRuntime"];
    onChange?: (id: string) => void;
  } = {},
): { host: PluginHost; logs: string[]; removals: string[] } {
  const voyage: VoyageLike = {
    getSnapshot: () => ({ ...SNAPSHOT }),
    getQuote: () => ({
      source: "encounter",
      id: "test:action",
      label: "Action",
      requirements: [],
      costs: [],
      gains: [],
      failCosts: [],
      odds: null,
      available: true,
    }),
    settleQuote: () => ({ isMenu: false, success: true }),
    exploreNode: vi.fn(() => true),
    desperateScavenge: vi.fn(() => true),
    adjustResource: vi.fn(),
  };
  const logs: string[] = [];
  const removals: string[] = [];
  const deps: HostDeps = {
    voyage,
    registry: {
      registerAction: vi.fn(),
      registerNode: vi.fn(),
      registerCutscene: vi.fn(),
      getAction: () => undefined,
      removePlugin: (id) => removals.push(id),
    },
    log: (message) => logs.push(message),
    events: { on: vi.fn() },
    isLocked: () => false,
    ...(options.onChange ? { onChange: options.onChange } : {}),
    createRuntime: options.createRuntime ?? createInMemoryRuntime,
  };
  return { host: new PluginHost(deps), logs, removals };
}

/** Host whose worker init and/or shutdown messages can be held and released. */
function makeGatedHost(
  gate: { init?: boolean; shutdown?: boolean },
  onChange?: (id: string) => void,
): { host: PluginHost; gates: { init?: () => void; shutdown?: () => void } } {
  const gates: { init?: () => void; shutdown?: () => void } = {};
  const { host } = makeHost({
    ...(onChange ? { onChange } : {}),
    createRuntime: (source) => {
      const runtime = createInMemoryRuntime(source);
      const post = runtime.postMessage.bind(runtime);
      runtime.postMessage = (message: HostMessage) => {
        if (gate.init && message.type === WORKER_MSG.init) {
          gates.init = () => post(message);
          return;
        }
        if (gate.shutdown && message.type === WORKER_MSG.shutdown) {
          gates.shutdown = () => post(message);
          return;
        }
        post(message);
      };
      return runtime;
    },
  });
  return { host, gates };
}

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function makeStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function makeVoyage(): Voyage {
  const conduit = new ConduitDeck({
    runway: GAME_DATA.runway,
    sectorPoolCounts: GAME_DATA.sectorPoolCounts,
    waypointHubInterval: GAME_DATA.config.WAYPOINT_HUB_INTERVAL,
    adjectives: GAME_DATA.procedural.adjectives,
    nouns: GAME_DATA.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  return new Voyage(
    new Registry(),
    GAME_DATA.config,
    conduit,
    new DifficultyModule({ presets: GAME_DATA.difficulties, config: GAME_DATA.config }),
  );
}

function makeOps(
  host: PluginHost,
  settings: PluginSettings,
  loads?: ArrayBuffer[],
): PluginWorkflowDeps {
  const mounter: PluginMounter = {
    isPluginActive: (id) => host.isPluginActive(id),
    waitUntilReady: (id) => host.waitUntilReady(id),
    loadZip: (bytes) => {
      loads?.push(bytes);
      return host.loadZip(bytes);
    },
    disable: (id, reason) => host.disable(id, reason),
    waitUntilStopped: (id) => host.waitUntilStopped(id),
  };
  return {
    mounter,
    hooks: { onLog: () => {} },
    registryUrl: REGISTRY_URL,
    settings,
    setError: () => {},
    onChanged: () => {},
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("boot membership", () => {
  it("mounts exactly the stored enabled ids, never the tutorial id", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["boot-stored", TUTORIAL_PLUGIN_ID]));
    const zips = new Map<string, ArrayBuffer>([
      ["boot-stored", await makeZip("boot-stored")],
      ["boot-default", await makeZip("boot-default")],
      [TUTORIAL_PLUGIN_ID, await makeZip(TUTORIAL_PLUGIN_ID)],
    ]);
    stubRegistryFetch(zips);
    const registry: PluginRegistry = {
      version: 1,
      plugins: [entry("boot-stored"), entry("boot-default", true), entry(TUTORIAL_PLUGIN_ID)],
    };
    const { host } = makeHost();

    const loaded = await loadRegistryPlugins(host, { onLog: () => {} }, registry, REGISTRY_URL);

    expect(loaded).toEqual(["boot-stored"]);
    expect(host.listPlugins().map((plugin) => plugin.id)).toEqual(["boot-stored"]);
    expect(host.isPluginActive("boot-default")).toBe(false);
    expect(host.isPluginActive(TUTORIAL_PLUGIN_ID)).toBe(false);
    expect(JSON.parse(localStorage.getItem(ENABLED_KEY) ?? "[]")).toEqual([
      "boot-stored",
      TUTORIAL_PLUGIN_ID,
    ]);
  });

  it("commits first-run defaults only after every default loaded", async () => {
    const zips = new Map<string, ArrayBuffer>([
      ["boot-alpha", await makeZip("boot-alpha")],
      ["boot-gamma", await makeZip("boot-gamma")],
    ]);
    const registry: PluginRegistry = {
      version: 1,
      plugins: [entry("boot-alpha", true), entry("boot-gamma", true)],
    };

    stubRegistryFetch(zips, new Set(["boot-gamma"]));
    const first = makeHost();
    const logs: string[] = [];
    expect(
      await loadRegistryPlugins(first.host, { onLog: (m) => logs.push(m) }, registry, REGISTRY_URL),
    ).toEqual(["boot-alpha"]);
    expect(localStorage.getItem(ENABLED_KEY)).toBeNull();
    expect(logs.join("\n")).toContain("boot-gamma");

    // Still a first run: the failed default is retried, not silently skipped.
    stubRegistryFetch(zips);
    const second = makeHost();
    expect(
      await loadRegistryPlugins(second.host, { onLog: () => {} }, registry, REGISTRY_URL),
    ).toEqual(["boot-alpha", "boot-gamma"]);
    expect(JSON.parse(localStorage.getItem(ENABLED_KEY) ?? "[]")).toEqual([
      "boot-alpha",
      "boot-gamma",
    ]);
  });
});

describe("resume reconciliation", () => {
  // The resume block is inline in src/main.ts (~1264-1279): its composition
  // cannot be invoked at P0. These pin the host-level facts that composition
  // depends on, plus the saved-list-wins behavior of the exported reconciler.
  it("applyEnabledPlugins makes the saved list win over the local one", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["resume-local"]));
    const zips = new Map<string, ArrayBuffer>([
      ["resume-keep", await makeZip("resume-keep")],
      ["resume-drop", await makeZip("resume-drop")],
    ]);
    stubRegistryFetch(zips);
    const registry: PluginRegistry = {
      version: 1,
      plugins: [entry("resume-keep"), entry("resume-drop")],
    };
    const { host } = makeHost();
    await host.loadZip(zips.get("resume-drop")!);
    expect(host.isPluginActive("resume-drop")).toBe(true);

    await applyEnabledPlugins(host, { onLog: () => {} }, registry, REGISTRY_URL, ["resume-keep"]);

    expect(host.isPluginActive("resume-keep")).toBe(true);
    expect(host.isPluginActive("resume-drop")).toBe(false);
    // The final list write is fire-and-forget today; wait for it to land.
    await vi.waitFor(() =>
      expect(JSON.parse(localStorage.getItem(ENABLED_KEY) ?? "[]")).toEqual(["resume-keep"]),
    );
    expect(readEnabled()).toEqual(["resume-keep"]);
    await host.waitUntilStopped("resume-drop");
  });

  it("waitUntilStopped resolves only after the worker acknowledged unmount", async () => {
    const { host, gates } = makeGatedHost({ shutdown: true });
    await host.loadZip(await makeZip("resume-await"));
    host.disable("resume-await", "resuming");

    let stopped = false;
    const waiting = host.waitUntilStopped("resume-await").then(() => {
      stopped = true;
    });
    await vi.waitFor(() => expect(gates.shutdown).toBeTypeOf("function"));
    expect(stopped).toBe(false);

    gates.shutdown!();
    await waiting;
    expect(stopped).toBe(true);
  });

  it("only exposes restored host storage to work done after the restore", async () => {
    const earlier = makeHost();
    earlier.host.restoreHostStorage(
      fitHostStorage({ "resume-storage": { token: "saved" } }).storage,
    );
    await earlier.host.loadZip(
      await makeZip(
        "resume-storage",
        `const plugin = {
           mount(api) {
             api.storage.get("token").then((value) => api.log("token:" + String(value)));
           },
           unmount() {},
         };`,
      ),
    );
    await vi.waitFor(() => expect(earlier.logs).toContain("[resume-storage] token:saved"));

    const later = makeHost();
    await later.host.loadZip(
      await makeZip(
        "resume-storage-late",
        `const plugin = {
           mount(api) {
             api.storage.get("token").then((value) => api.log("token:" + String(value)));
           },
           unmount() {},
         };`,
      ),
    );
    later.host.restoreHostStorage(
      fitHostStorage({ "resume-storage-late": { token: "saved" } }).storage,
    );
    await vi.waitFor(() => expect(later.logs).toContain("[resume-storage-late] token:undefined"));
  });

  it("restoreHostStorage replaces what a mounted plugin sees", async () => {
    const { host, logs } = makeHost();
    await host.loadZip(
      await makeZip(
        "resume-replace",
        `const plugin = {
           mount(api) {
             api.on("afterAction", () => {
               api.storage.get("token").then((value) => api.log("token:" + String(value)));
             });
           },
           unmount() {},
         };`,
      ),
    );

    host.emit("afterAction", {});
    await host.whenIdle();
    host.restoreHostStorage(fitHostStorage({ "resume-replace": { token: "saved" } }).storage);
    host.emit("afterAction", {});
    await host.whenIdle();

    await vi.waitFor(() =>
      expect(logs).toEqual(
        expect.arrayContaining([
          "[resume-replace] token:undefined",
          "[resume-replace] token:saved",
        ]),
      ),
    );
    expect(host.serializeAllStorage()).toEqual({ "resume-replace": { token: "saved" } });
  });
});

describe("tutorial membership", () => {
  it("mounts the tutorial without writing the enabled key or the save list", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["other-plugin", TUTORIAL_PLUGIN_ID]));
    const { host } = makeHost();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const tutorial = createTutorial({
      host,
      bundledPluginsReady: async () => [],
      refresh: () => {},
      getRegistry: () => ({ version: 1, plugins: [entry(TUTORIAL_PLUGIN_ID)] }),
      getRegistryUrl: () => REGISTRY_URL,
      fetchZip: async () => makeZip(TUTORIAL_PLUGIN_ID),
    });

    await tutorial.loadTutorialPlugin();

    expect(host.isPluginActive(TUTORIAL_PLUGIN_ID)).toBe(true);
    expect(setItem.mock.calls.filter(([key]) => key === ENABLED_KEY)).toEqual([]);
    // Untouched on disk, and filtered out of ordinary membership.
    expect(JSON.parse(localStorage.getItem(ENABLED_KEY) ?? "[]")).toEqual([
      "other-plugin",
      TUTORIAL_PLUGIN_ID,
    ]);
    expect(readEnabled()).toEqual(["other-plugin"]);

    const storage = makeStorage();
    const save = new SaveSystem({
      storage,
      voyage: makeVoyage(),
      getEnabledPlugins: () => readEnabled(),
    });
    save.save();
    const payload = JSON.parse(storage.map.get(VoyageArchive.STORAGE_KEY) ?? "{}") as {
      enabledPlugins?: string[];
    };
    expect(payload.enabledPlugins).toEqual(["other-plugin"]);
  });
});

describe("toggle races", () => {
  it("toggling off during a mount aborts the mount and leaves the plugin disabled", async () => {
    const id = "toggle-off-mount";
    stubRegistryFetch(new Map([[id, await makeZip(id)]]));
    const { host, gates } = makeGatedHost({ init: true });
    const settings = new PluginSettings(fakeStorage());
    const ops = makeOps(host, settings, []);

    await verifyEntry(ops, entry(id));
    const onboard = onboardEntry(ops, entry(id));
    await vi.waitFor(() => expect(gates.init).toBeTypeOf("function"));
    expect(host.isPluginActive(id)).toBe(true);

    disableEntry(ops, entry(id));
    gates.init!();
    await onboard;
    await host.waitUntilStopped(id);
    await vi.waitFor(() => expect(settings.enabled).toEqual([]));

    // Recorded today: the in-flight mount is rejected, not resumed.
    expect(host.isPluginActive(id)).toBe(false);
    expect(settings.lifecycleOf(id)).toBe("failed");
  });

  it("toggling on while stopping waits for the shutdown, then mounts", async () => {
    const id = "toggle-on-stopping";
    const zips = new Map([[id, await makeZip(id)]]);
    stubRegistryFetch(zips);
    const { host, gates } = makeGatedHost({ shutdown: true });
    const settings = new PluginSettings(fakeStorage());
    const loads: ArrayBuffer[] = [];
    const ops = makeOps(host, settings, loads);

    await host.loadZip(zips.get(id)!);
    await verifyEntry(ops, entry(id));
    disableEntry(ops, entry(id));
    await vi.waitFor(() => expect(gates.shutdown).toBeTypeOf("function"));

    const onboard = onboardEntry(ops, entry(id));
    await Promise.resolve();
    // Recorded today: the toggle waits (stopped), it does not mount early.
    expect(loads).toHaveLength(0);
    expect(settings.lifecycleOf(id)).toBe("stopped");

    gates.shutdown!();
    await onboard;
    expect(loads).toHaveLength(1);
    expect(host.isPluginActive(id)).toBe(true);
    expect(settings.isEnabled(id)).toBe(true);
  });
});

describe("host stops failing plugins", () => {
  it("stops a plugin whose worker errors and notifies onChange", async () => {
    const id = "crash-worker";
    let runtime: PluginRuntime | undefined;
    const onChange = vi.fn();
    const { host, removals } = makeHost({
      onChange,
      createRuntime: (source) => {
        runtime = createInMemoryRuntime(source);
        return runtime;
      },
    });
    await host.loadZip(await makeZip(id));
    expect(host.isPluginActive(id)).toBe(true);

    runtime!.onerror?.({ message: "worker crashed" } as ErrorEvent);
    await host.waitUntilStopped(id);

    expect(host.isPluginActive(id)).toBe(false);
    expect(removals).toContain(id);
    expect(onChange).toHaveBeenCalledWith(id);
  });

  it("stops a plugin whose mount times out and notifies onChange", async () => {
    const id = "timeout-worker";
    const zip = await makeZip(
      id,
      `const plugin = { mount() { return new Promise(() => {}); }, unmount() {} };`,
    );
    // Keep JSZip's setImmediate real; only the mount/shutdown timers are faked.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const onChange = vi.fn();
      const { host } = makeHost({ onChange });
      const mounting = host.loadZip(zip);
      const rejected = expect(mounting).rejects.toThrow("mount timed out");

      // The mount timer is scheduled after the zip parses.
      for (let i = 0; i < 100 && !host.listPlugins().some((plugin) => plugin.id === id); i++) {
        await nextMacrotask();
      }
      expect(host.listPlugins().some((plugin) => plugin.id === id)).toBe(true);
      await vi.advanceTimersByTimeAsync(PLUGIN_MOUNT_TIMEOUT_MS);
      await rejected;
      await vi.advanceTimersByTimeAsync(PLUGIN_SHUTDOWN_TIMEOUT_MS);

      expect(host.isPluginActive(id)).toBe(false);
      expect(onChange).toHaveBeenCalledWith(id);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("save payload membership", () => {
  it("writes the current enabled membership into the saved payload", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["member-a", "member-b"]));
    const storage = makeStorage();
    const save = new SaveSystem({
      storage,
      voyage: makeVoyage(),
      getEnabledPlugins: () => readEnabled(),
    });

    save.save();
    const read = (): string[] | undefined =>
      (
        JSON.parse(storage.map.get(VoyageArchive.STORAGE_KEY) ?? "{}") as {
          enabledPlugins?: string[];
        }
      ).enabledPlugins;
    expect(read()).toEqual(["member-a", "member-b"]);

    await pluginSettings.disable("member-b");
    save.save();
    expect(read()).toEqual(["member-a"]);
  });
});
