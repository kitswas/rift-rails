import { describe, expect, it, vi } from "vitest";
import { TEST_CONTENT } from "./helpers/content";
import { blockedGrantPhases, PluginHost } from "../src/game/host";
import { isCompatible, ManifestError, parseManifest } from "../src/game/manifest";
import { ENABLED_KEY, PluginSession } from "../src/game/pluginSession";
import { MAX_GRANT_AMOUNT, PLUGIN_SHUTDOWN_TIMEOUT_MS } from "../src/game/policy";
import { Registry } from "../src/game/registry";
import { HOST_API_VERSION, WORKER_MSG } from "../src/game/workerProtocol";
import type {
  GrantOp,
  HostDeps,
  PluginStopReason,
  RegistryLike,
  StateSnapshot,
  VoyageLike,
} from "../src/game/workerProtocol";
import type { ActionQuote } from "../src/game/actionQuote";
import type { GameAction, NodeDefinition } from "../src/game/types";
import corvusManifest from "../packages/corvus-tutorial/manifest.json";

const VALID_MANIFEST = {
  id: "test-plugin",
  name: "Test Plugin",
  version: "1.0.0",
  minApi: HOST_API_VERSION,
  entry: "main.js",
  permissions: ["voyage:adjustResource"],
} as const;

describe("manifest validation", () => {
  it("accepts a valid manifest", () => {
    const manifest = parseManifest(VALID_MANIFEST);
    expect(manifest.id).toBe("test-plugin");
    expect(manifest.minApi).toBe(HOST_API_VERSION);
    expect(isCompatible(manifest)).toBe(true);
  });

  it("accepts the explicit network permission", () => {
    expect(parseManifest({ ...VALID_MANIFEST, permissions: ["net:fetch"] }).permissions).toEqual([
      "net:fetch",
    ]);
  });

  it("accepts the bundled Corvus tutorial manifest targeting HOST_API_VERSION", () => {
    const manifest = parseManifest(corvusManifest);
    expect(manifest.id).toBe("corvus-tutorial");
    expect(manifest.entry).toBe("main.js");
    expect(manifest.minApi).toBe(HOST_API_VERSION);
    expect(isCompatible(manifest)).toBe(true);
  });

  it("rejects minApi above the host version", () => {
    expect(() => parseManifest({ ...VALID_MANIFEST, minApi: HOST_API_VERSION + 1 })).toThrow(
      ManifestError,
    );
    expect(isCompatible({ minApi: HOST_API_VERSION + 1 })).toBe(false);
  });

  it("rejects plugins using the removed pre-lifecycle API", () => {
    expect(() => parseManifest({ ...VALID_MANIFEST, minApi: 3 })).toThrow(
      /minApi must be at least 6/,
    );
    expect(isCompatible({ minApi: 3 })).toBe(false);
  });

  it("rejects bad id, version, entry and permissions", () => {
    expect(() => parseManifest({ ...VALID_MANIFEST, id: "bad id!" })).toThrow(ManifestError);
    expect(() => parseManifest({ ...VALID_MANIFEST, version: "1.0" })).toThrow(ManifestError);
    expect(() => parseManifest({ ...VALID_MANIFEST, entry: "../main.js" })).toThrow(ManifestError);
    expect(() => parseManifest({ ...VALID_MANIFEST, permissions: ["voyage:fly"] })).toThrow(
      ManifestError,
    );
  });
});

describe("registry duplicate registration", () => {
  const action: GameAction = { label: "Dup", requires: {}, consumes: [] };
  const node: NodeDefinition = {
    id: "n",
    label: "Node",
    desc: "",
    exploreCost: 1,
    isHub: false,
    actions: [],
  };

  it("throws on duplicate action id", () => {
    const registry = new Registry();
    registry.registerAction("dup", action);
    expect(() => registry.registerAction("dup", action)).toThrow(/Duplicate registration: dup/);
  });

  it("throws on duplicate node id", () => {
    const registry = new Registry();
    registry.registerNode("n", node);
    expect(() => registry.registerNode("n", node)).toThrow(/Duplicate registration: n/);
  });
});

// PluginHost grant handling with mocked deps (no Worker needed).
function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

/** Session that already has test-plugin in its membership, for host stop tests. */
function stopTestSession(): PluginSession {
  const storage = fakeStorage();
  storage.setItem(ENABLED_KEY, JSON.stringify(["test-plugin"]));
  return new PluginSession({
    mounter: {
      isPluginActive: () => false,
      waitUntilReady: async () => {},
      loadZip: async () => ({ id: "stub" }),
      disable: vi.fn(),
      waitUntilStopped: async () => {},
    },
    storage,
  });
}

function makeHost(
  permissions: string[],
  ready = true,
  locked = false,
  caps: { hullCap?: number; energyCap?: number; onChange?: HostDeps["onChange"] } = {},
) {
  const messages: { type: string; ok?: boolean; reason?: string; message?: string }[] = [];
  const registryRemovals: string[] = [];
  const logs: string[] = [];
  const voyageState: StateSnapshot = {
    phase: "START",
    jumpCount: 1,
    dimId: "hub",
    dimName: "Scrapyard Outpost",
    hull: 100,
    fuel: 50,
    flux: 0,
    rep: 0,
    energy: 2,
    engineTier: 0,
    weaponTier: 0,
    modules: [],
    carriages: [],
    isSurveyed: false,
    seenCutscenes: [],
  };
  const quote: ActionQuote = {
    source: "encounter",
    id: "test-plugin:trade",
    label: "Trade",
    requirements: [],
    costs: [],
    gains: [],
    failCosts: [],
    odds: null,
    available: true,
  };
  const voyage: VoyageLike = {
    getSnapshot: () => ({ ...voyageState }),
    getQuote: vi.fn(() => quote),
    executeQuote: vi.fn(() => ({ isMenu: false as const, success: true })),
    exploreNode: vi.fn(() => true),
    desperateScavenge: vi.fn(() => true),
    adjustResource: (resource, amount) => {
      const cap =
        resource === "hull"
          ? (caps.hullCap ?? Number.MAX_SAFE_INTEGER)
          : resource === "energy"
            ? (caps.energyCap ?? Number.MAX_SAFE_INTEGER)
            : Number.MAX_SAFE_INTEGER;
      voyageState[resource] = Math.max(0, Math.min(cap, voyageState[resource] + amount));
    },
  };
  const actions = new Map<string, GameAction>();
  const nodes = new Map<string, unknown>();
  const cutscenes = new Map<string, unknown>();
  const missions = new Map<string, unknown>();
  const registeredStories: { pluginId: string; definition: unknown }[] = [];
  const registry: RegistryLike = {
    registerAction: (pluginId, def) => void actions.set(`${pluginId}:${def.id}`, def),
    registerNode: (pluginId, def) => {
      const id = `${pluginId}:${def.id}`;
      nodes.set(id, {
        ...def,
        id,
        actions: def.actions.map((actionId) => `${pluginId}:${actionId}`),
      });
    },
    registerCutscene: (pluginId, def) =>
      void cutscenes.set(`${pluginId}:${def.id}`, { ...def, id: `${pluginId}:${def.id}` }),
    registerMission: (pluginId, def) =>
      void missions.set(`${pluginId}:${def.id}`, { ...def, id: `${pluginId}:${def.id}` }),
    getAction: (id) => actions.get(id),
    removePlugin: (pluginId) => {
      registryRemovals.push(pluginId);
      for (const key of actions.keys()) if (key.startsWith(`${pluginId}:`)) actions.delete(key);
      for (const key of nodes.keys()) if (key.startsWith(`${pluginId}:`)) nodes.delete(key);
      for (const key of cutscenes.keys()) if (key.startsWith(`${pluginId}:`)) cutscenes.delete(key);
      for (const key of missions.keys()) if (key.startsWith(`${pluginId}:`)) missions.delete(key);
    },
  };
  const deps: HostDeps = {
    blockedGrantPhases: blockedGrantPhases(TEST_CONTENT.phases),
    voyage,
    registry,
    storylines: {
      register: (pluginId, definition) => registeredStories.push({ pluginId, definition }),
      removePlugin: () => {},
    },
    log: (message) => logs.push(message),
    events: { on: () => {} },
    isLocked: () => locked,
    ...(caps.onChange ? { onChange: caps.onChange } : {}),
  };
  const host = new PluginHost(deps);
  const fakeWorker = {
    postMessage: vi.fn((msg: { type: string; ok?: boolean; reason?: string; message?: string }) =>
      messages.push(msg),
    ),
    terminate: vi.fn(),
  };
  (host as unknown as { plugins: Map<string, unknown> }).plugins.set("test-plugin", {
    manifest: { ...VALID_MANIFEST, permissions },
    worker: fakeWorker,
    blobUrl: "blob:fake",
    active: true,
    ready,
    stopping: false,
    pendingEvents: 0,
    stoppedWaiters: [],
    shutdownTimer: null,
    stopReason: "",
  });
  const grant = (op: GrantOp) => {
    (host as unknown as { handleGrant(id: string, reqId: number, op: GrantOp): void }).handleGrant(
      "test-plugin",
      messages.length + 1,
      op,
    );
    return messages[messages.length - 1];
  };
  const registerOne = (id: string, kind: "action" | "node", def: unknown): void => {
    (
      host as unknown as { registerOne(id: string, kind: "action" | "node", def: unknown): void }
    ).registerOne(id, kind, def);
  };
  return {
    grant,
    voyageState,
    voyage,
    registerOne,
    actions,
    nodes,
    cutscenes,
    missions,
    registeredStories,
    registryRemovals,
    logs,
    fakeWorker,
    host,
  };
}

describe("plugin registration", () => {
  it("resolves waitUntilStopped after unmount", async () => {
    const { host, fakeWorker } = makeHost([]);
    host.disable("test-plugin", "test");
    let done = false;
    const waiting = host.waitUntilStopped("test-plugin").then(() => {
      done = true;
    });
    expect(done).toBe(false);
    (host as unknown as { handleMessage(id: string, msg: { type: string }): void }).handleMessage(
      "test-plugin",
      { type: WORKER_MSG.unmounted },
    );
    await waiting;
    expect(done).toBe(true);
    expect(fakeWorker.terminate).toHaveBeenCalledTimes(1);
  });

  it("waits for mount readiness", async () => {
    const { host } = makeHost([], false);
    const ready = host.waitUntilReady("test-plugin");
    (
      host as unknown as {
        handleMessage(id: string, message: { type: string }): void;
      }
    ).handleMessage("test-plugin", { type: "ready" });
    await expect(ready).resolves.toBeUndefined();
  });

  it("resolves whenIdle after a plugin with events in flight is disabled", async () => {
    const { host } = makeHost([]);
    host.emit("afterJump", { jumpCount: 2 });
    let idle = false;
    const waiting = host.whenIdle().then(() => {
      idle = true;
    });
    expect(idle).toBe(false);

    // The worker dies before it can report event-settled: its events are discarded.
    host.disable("test-plugin", "test");
    (host as unknown as { handleMessage(id: string, msg: { type: string }): void }).handleMessage(
      "test-plugin",
      { type: WORKER_MSG.unmounted },
    );

    await waiting;
    expect(idle).toBe(true);
  });

  it("still counts settled events while a plugin runs", async () => {
    const { host } = makeHost([]);
    host.emit("afterJump", { jumpCount: 2 });
    let idle = false;
    const waiting = host.whenIdle().then(() => {
      idle = true;
    });
    (
      host as unknown as { handleMessage(id: string, msg: { type: string; event?: string }): void }
    ).handleMessage("test-plugin", { type: WORKER_MSG.eventSettled, event: "afterJump" });
    await waiting;
    expect(idle).toBe(true);
  });

  it("ignores malformed worker messages without stopping the host", () => {
    const { host, logs } = makeHost([]);
    const handle = (
      host as unknown as { handleMessage(id: string, msg: unknown): void }
    ).handleMessage.bind(host);
    for (const msg of [null, "not-a-message", {}, { type: "unknown-type" }, 42]) {
      expect(() => handle("test-plugin", msg)).not.toThrow();
    }
    handle("test-plugin", { type: WORKER_MSG.log, msg: "still alive" });
    expect(logs).toContain("[test-plugin] still alive");
    expect(host.isPluginActive("test-plugin")).toBe(true);
  });

  it("ignores a forged event-settled from a plugin with no events in flight", async () => {
    const { host } = makeHost([]);
    host.emit("afterJump", { jumpCount: 2 });
    const plugins = (host as unknown as { plugins: Map<string, unknown> }).plugins;
    plugins.set("other-plugin", {
      manifest: { ...VALID_MANIFEST, id: "other-plugin", permissions: [] },
      worker: { postMessage: vi.fn(), terminate: vi.fn() },
      active: true,
      ready: true,
      stopping: false,
      pendingEvents: 0,
      stoppedWaiters: [],
      shutdownTimer: null,
    });
    let idle = false;
    const waiting = host.whenIdle().then(() => {
      idle = true;
    });
    expect(idle).toBe(false);
    const handle = (
      host as unknown as { handleMessage(id: string, msg: { type: string }): void }
    ).handleMessage.bind(host);

    handle("other-plugin", { type: WORKER_MSG.eventSettled });
    await Promise.resolve();
    expect(idle).toBe(false);

    handle("test-plugin", { type: WORKER_MSG.eventSettled });
    await waiting;
    expect(idle).toBe(true);
  });

  it("refuses to mount plugin cargo once the voyage is locked", async () => {
    const { host } = makeHost([], true, true);
    await expect(host.loadZip(new ArrayBuffer(8))).rejects.toThrow(/sealed/);
  });

  it("notifies the host listener when a plugin is stopped", () => {
    const stopped: string[] = [];
    const { host } = makeHost([], true, false, { onChange: (id: string) => stopped.push(id) });
    host.disable("test-plugin", "test");
    (host as unknown as { handleMessage(id: string, msg: { type: string }): void }).handleMessage(
      "test-plugin",
      { type: WORKER_MSG.unmounted },
    );
    expect(stopped).toEqual(["test-plugin"]);
  });

  it("drops worker log spam past the per-plugin budget", () => {
    const { host, logs } = makeHost([]);
    const post = (n: number) =>
      (
        host as unknown as { handleMessage(id: string, msg: { type: string; msg: string }): void }
      ).handleMessage("test-plugin", { type: WORKER_MSG.log, msg: "x".repeat(n) });
    for (let i = 0; i < 25; i++) post(10);
    // 20 accepted lines, then one warning; the rest are dropped.
    expect(logs.filter((line) => line.includes("[test-plugin] x"))).toHaveLength(20);
    expect(logs.some((line) => line.includes("log rate limited"))).toBe(true);
    expect(logs).toHaveLength(21);
  });

  it("clamps grants to the injected voyage caps", () => {
    const { grant, voyageState } = makeHost(["voyage:adjustResource"], true, false, {
      hullCap: 60,
    });
    voyageState.hull = 100;
    const reply = grant({ kind: "adjustResource", resource: "hull", amount: 50 });
    expect(reply?.ok).toBe(true);
    expect(voyageState.hull).toBe(60);
  });

  it("runs unmount before terminating and removes plugin registrations immediately", async () => {
    const { host, fakeWorker, registryRemovals } = makeHost([], false);
    const ready = host.waitUntilReady("test-plugin");
    host.disable("test-plugin", "user-disabled");
    await expect(ready).rejects.toThrow("user-disabled");
    expect(host.isPluginActive("test-plugin")).toBe(false);
    expect(registryRemovals).toContain("test-plugin");
    expect(fakeWorker.postMessage).toHaveBeenCalledWith({ type: "shutdown" });
    expect(fakeWorker.terminate).not.toHaveBeenCalled();

    (
      host as unknown as {
        handleMessage(id: string, message: { type: string }): void;
      }
    ).handleMessage("test-plugin", { type: "unmounted" });
    expect(fakeWorker.terminate).toHaveBeenCalledOnce();
  });

  it("force-terminates after unmount failure and records the error", () => {
    const { host, fakeWorker, logs } = makeHost([]);
    host.disable("test-plugin", "user-disabled");
    (
      host as unknown as {
        handleMessage(id: string, message: { type: string; message?: string }): void;
      }
    ).handleMessage("test-plugin", { type: "unmount-error", message: "cleanup failed" });
    expect(fakeWorker.terminate).toHaveBeenCalledOnce();
    expect(logs).toContain("plugin unmount incomplete: test-plugin (cleanup failed)");
  });

  it("force-terminates when unmount never acknowledges", async () => {
    vi.useFakeTimers();
    try {
      const { host, fakeWorker, logs } = makeHost([]);
      host.disable("test-plugin", "user-disabled");
      await vi.advanceTimersByTimeAsync(PLUGIN_SHUTDOWN_TIMEOUT_MS);
      expect(fakeWorker.terminate).toHaveBeenCalledOnce();
      expect(logs).toContain("plugin unmount incomplete: test-plugin (unmount timed out)");
    } finally {
      vi.useRealTimers();
    }
  });

  it("namespaces node action references and makes numeric rules executable", () => {
    const { registerOne, actions, nodes } = makeHost(["voyage:executeAction"]);
    registerOne("test-plugin", "action", {
      id: "trade",
      label: "Trade",
      consumes: [{ res: "fuel", amount: 2 }],
      produces: [{ res: "flux", amount: 3 }],
    });
    registerOne("test-plugin", "node", {
      id: "market",
      label: "Market",
      actions: ["trade"],
    });

    const action = actions.get("test-plugin:trade") as {
      consumes: { amount: (state: unknown, config: unknown, rules: unknown) => number }[];
      produces: { amount: (state: unknown, config: unknown, rules: unknown) => number }[];
    };
    expect(action.consumes[0]?.amount({}, {}, {})).toBe(2);
    expect(action.produces[0]?.amount({}, {}, {})).toBe(3);
    expect(nodes.get("test-plugin:market")).toMatchObject({ actions: ["test-plugin:trade"] });
  });

  it("executes plugin actions by local id through grants", () => {
    const { registerOne, grant, voyage } = makeHost(["voyage:executeAction"]);
    registerOne("test-plugin", "action", { id: "trade", label: "Trade" });
    grant({ kind: "executeAction", actionId: "trade" });
    expect(voyage.getQuote).toHaveBeenCalledWith("test-plugin:trade");
    expect(voyage.executeQuote).toHaveBeenCalled();
  });

  it("forwards worker storyline registrations to the host storyline service", () => {
    const { host, registeredStories } = makeHost([]);
    const definition = { id: "short-story", title: "Short Story" };
    (
      host as unknown as {
        handleMessage(id: string, message: { type: string; def: unknown }): void;
      }
    ).handleMessage("test-plugin", { type: "register-storyline", def: definition });
    expect(registeredStories).toEqual([{ pluginId: "test-plugin", definition }]);
  });

  it("registers plugin-owned cutscenes under the plugin namespace", () => {
    const { host, cutscenes } = makeHost([]);
    const definition = {
      id: "wp1",
      beats: [{ text: "Welcome aboard.", choiceA: "Continue", choiceB: "Later" }],
    };
    (
      host as unknown as {
        handleMessage(id: string, message: { type: string; def: unknown }): void;
      }
    ).handleMessage("test-plugin", { type: "register-cutscene", def: definition });
    expect(cutscenes.get("test-plugin:wp1")).toMatchObject({
      id: "test-plugin:wp1",
      beats: definition.beats,
    });
  });

  it("registers plugin missions under the plugin namespace", () => {
    const { host, missions } = makeHost([]);
    const definition = {
      id: "supply",
      label: "Supply",
      steps: ["hunt", "test-plugin:market"],
      repReq: 2,
      rewardFlux: 40,
      once: true,
    };
    (
      host as unknown as {
        handleMessage(id: string, message: { type: string; def: unknown }): void;
      }
    ).handleMessage("test-plugin", { type: "register-mission", def: definition });
    expect(missions.get("test-plugin:supply")).toMatchObject({
      id: "test-plugin:supply",
      steps: ["hunt", "test-plugin:market"],
      repReq: 2,
      once: true,
    });
  });

  it("accepts and normalizes mission requiresCarriages", () => {
    const { host, missions } = makeHost([]);
    (
      host as unknown as {
        handleMessage(id: string, message: { type: string; def: unknown }): void;
      }
    ).handleMessage("test-plugin", {
      type: "register-mission",
      def: {
        id: "carriage-run",
        label: "Carriage Run",
        steps: ["hunt"],
        requiresCarriages: ["Passenger Carriage", "Greenhouse"],
      },
    });
    expect(missions.get("test-plugin:carriage-run")).toMatchObject({
      requiresCarriages: ["Passenger Carriage", "Greenhouse"],
    });
  });

  it("rejects malformed mission requiresCarriages", () => {
    for (const requiresCarriages of [
      "Passenger Carriage",
      [1],
      [""],
      ["Greenhouse", "Greenhouse"],
      Array.from({ length: 17 }, (_, i) => `Carriage ${i}`),
    ]) {
      const { host, missions, logs } = makeHost([]);
      (
        host as unknown as {
          handleMessage(id: string, message: { type: string; def: unknown }): void;
        }
      ).handleMessage("test-plugin", {
        type: "register-mission",
        def: { id: "bad", label: "Bad", steps: ["hunt"], requiresCarriages },
      });
      expect(missions.size).toBe(0);
      expect(logs).toContain("[test-plugin] rejected mission: invalid definition");
    }
  });

  it("rejects a mission with a non-boolean once flag", () => {
    const { host, missions, logs } = makeHost([]);
    (
      host as unknown as {
        handleMessage(id: string, message: { type: string; def: unknown }): void;
      }
    ).handleMessage("test-plugin", {
      type: "register-mission",
      def: { id: "bad", label: "Bad", steps: ["hunt"], once: "yes" },
    });
    expect(missions.size).toBe(0);
    expect(logs).toContain("[test-plugin] rejected mission: invalid definition");
  });

  it("rejects a mission without steps", () => {
    const { host, missions, logs } = makeHost([]);
    (
      host as unknown as {
        handleMessage(id: string, message: { type: string; def: unknown }): void;
      }
    ).handleMessage("test-plugin", {
      type: "register-mission",
      def: { id: "bad", label: "Bad" },
    });
    expect(missions.size).toBe(0);
    expect(logs).toContain("[test-plugin] rejected mission: invalid definition");
  });

  it("writes plugin API calls to the browser console at debug level", () => {
    const { host } = makeHost([]);
    const consoleDebug = vi.spyOn(console, "debug").mockImplementation(() => {});
    try {
      (
        host as unknown as {
          handleMessage(
            id: string,
            message: { type: string; method: string; phase: string; args: unknown },
          ): void;
        }
      ).handleMessage("test-plugin", {
        type: "api-call",
        method: "registerStoryline",
        phase: "call",
        args: { id: "lost-lantern" },
      });

      expect(consoleDebug).toHaveBeenCalledWith(
        "[rift-rails:plugins:api]",
        "test-plugin.registerStoryline",
        {
          phase: "call",
          args: { id: "lost-lantern" },
        },
      );
    } finally {
      consoleDebug.mockRestore();
    }
  });
});

describe("host stop notifications", () => {
  const handle = (host: PluginHost, msg: unknown): void =>
    (host as unknown as { handleMessage(id: string, message: unknown): void }).handleMessage(
      "test-plugin",
      msg,
    );

  const makeStopHost = (
    settings: PluginSession,
  ): { host: PluginHost; stops: PluginStopReason[] } => {
    const stops: PluginStopReason[] = [];
    const { host } = makeHost([], true, false, {
      onChange: (id, reason) => {
        stops.push(reason);
        settings.noteHostStop(id, reason);
      },
    });
    return { host, stops };
  };

  it("reports a plugin failure as failed with its reason, keeping membership", async () => {
    const settings = stopTestSession();
    const { host, stops } = makeStopHost(settings);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      handle(host, { type: WORKER_MSG.fatal, message: "boom" });
      handle(host, { type: WORKER_MSG.unmounted });

      expect(stops).toEqual([{ outcome: "worker-error", detail: "boom" }]);
      expect(settings.lifecycleOf("test-plugin")).toBe("failed");
      expect(settings.view("test-plugin").reason).toBe("boom");
      expect(settings.isEnabled("test-plugin")).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        "[rift-rails:plugins]",
        expect.stringContaining("test-plugin"),
        "worker-error",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("reports a user disable as stopped, keeping membership", async () => {
    const settings = stopTestSession();
    const { host, stops } = makeStopHost(settings);

    host.disable("test-plugin", "user-disabled");
    handle(host, { type: WORKER_MSG.unmounted });

    expect(stops).toEqual([{ outcome: "disabled", detail: "user-disabled" }]);
    expect(settings.lifecycleOf("test-plugin")).toBe("stopped");
    expect(settings.view("test-plugin").reason).toBe("");
    expect(settings.isEnabled("test-plugin")).toBe(true);
  });

  it("reports an unmount error with its own outcome", () => {
    const settings = stopTestSession();
    const { host, stops } = makeStopHost(settings);

    host.disable("test-plugin", "user-disabled");
    handle(host, { type: WORKER_MSG.unmountError, message: "cleanup failed" });

    expect(stops).toEqual([{ outcome: "unmount-error", detail: "cleanup failed" }]);
    expect(settings.lifecycleOf("test-plugin")).toBe("failed");
    expect(settings.view("test-plugin").reason).toBe("cleanup failed");
  });

  it("reports a shutdown timeout as failed", async () => {
    vi.useFakeTimers();
    try {
      const settings = stopTestSession();
      const { host, stops } = makeStopHost(settings);

      host.disable("test-plugin", "user-disabled");
      await vi.advanceTimersByTimeAsync(PLUGIN_SHUTDOWN_TIMEOUT_MS);

      expect(stops).toEqual([{ outcome: "shutdown-timeout", detail: "unmount timed out" }]);
      expect(settings.lifecycleOf("test-plugin")).toBe("failed");
      expect(settings.view("test-plugin").reason).toBe("unmount timed out");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("host grant bounds", () => {
  it("rejects ops without the matching permission", () => {
    const { grant } = makeHost([]);
    expect(grant({ kind: "adjustResource", resource: "fuel", amount: 5 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("missing permission"),
    });
  });

  it("rejects unknown op kinds", () => {
    const { grant } = makeHost(["*"]);
    expect(grant({ kind: "fly" } as unknown as GrantOp)).toMatchObject({
      ok: false,
      reason: "unknown op",
    });
  });

  it("rejects non-adjustable resources", () => {
    const { grant } = makeHost(["*"]);
    expect(grant({ kind: "adjustResource", resource: "jumpCount", amount: 5 })).toMatchObject({
      ok: false,
      reason: "resource not adjustable: jumpCount",
    });
  });

  it("rejects amounts above MAX_GRANT_AMOUNT", () => {
    const { grant } = makeHost(["*"]);
    expect(
      grant({ kind: "adjustResource", resource: "fuel", amount: MAX_GRANT_AMOUNT + 1 }),
    ).toMatchObject({ ok: false, reason: "amount out of range" });
  });

  it("applies permitted adjustResource grants", () => {
    const { grant, voyageState } = makeHost(["voyage:adjustResource"]);
    expect(grant({ kind: "adjustResource", resource: "fuel", amount: 5 })).toMatchObject({
      ok: true,
    });
    expect(voyageState.fuel).toBe(55);
  });

  it("refuses all grants while the voyage is DEAD", () => {
    const { grant, voyageState } = makeHost(["voyage:adjustResource"]);
    voyageState.phase = "DEAD";
    expect(grant({ kind: "adjustResource", resource: "fuel", amount: 5 })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("DEAD"),
    });
    expect(voyageState.fuel).toBe(50);
  });

  it("rate-limits the 51st adjustResource grant inside the 1s window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    try {
      const { grant } = makeHost(["voyage:adjustResource"]);
      for (let i = 0; i < 50; i++) {
        expect(grant({ kind: "adjustResource", resource: "fuel", amount: 1 })).toMatchObject({
          ok: true,
        });
      }
      expect(grant({ kind: "adjustResource", resource: "fuel", amount: 1 })).toMatchObject({
        ok: false,
        reason: expect.stringContaining("rate limit"),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("rate-limits the 51st explore grant inside the 1s window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    try {
      const { grant, voyage } = makeHost(["voyage:explore"]);
      for (let i = 0; i < 50; i++) {
        expect(grant({ kind: "explore" })).toMatchObject({ ok: true });
      }
      expect(grant({ kind: "explore" })).toMatchObject({
        ok: false,
        reason: "grant rate limit exceeded",
      });
      expect(voyage.exploreNode).toHaveBeenCalledTimes(50);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rate-limits cumulative grant volume above 10000 inside the 1s window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    try {
      const { grant, voyageState } = makeHost(["voyage:adjustResource"]);
      expect(grant({ kind: "adjustResource", resource: "fuel", amount: 10000 })).toMatchObject({
        ok: true,
      });
      expect(grant({ kind: "adjustResource", resource: "fuel", amount: 1 })).toMatchObject({
        ok: false,
        reason: expect.stringContaining("rate limit"),
      });
      expect(voyageState.fuel).toBe(10050);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses explore grants without voyage:explore permission", () => {
    const { grant, voyage } = makeHost([]);
    expect(grant({ kind: "explore" })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("voyage:explore"),
    });
    expect(voyage.exploreNode).not.toHaveBeenCalled();
  });

  it("refuses desperateScavenge grants without voyage:desperate permission", () => {
    const { grant, voyage } = makeHost([]);
    expect(grant({ kind: "desperateScavenge" })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("voyage:desperate"),
    });
    expect(voyage.desperateScavenge).not.toHaveBeenCalled();
  });
});
