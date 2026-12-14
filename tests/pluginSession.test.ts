import { beforeEach, describe, expect, it, vi } from "vitest";
import { ENABLED_KEY, PluginSession } from "../src/game/pluginSession";
import type { SettingsStorage } from "../src/game/pluginSession";
import type { PluginExecutor } from "../src/game/workerProtocol";
import type { PluginRegistryEntry } from "../src/game/pluginRegistry";

const fetchZip = vi.hoisted(() => vi.fn(async () => new ArrayBuffer(8)));

vi.mock("../src/game/pluginRegistry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/game/pluginRegistry")>();
  return { ...actual, fetchVerifiedPluginZip: fetchZip, isEntryCompatible: () => true };
});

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

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function stubMounter(overrides: Partial<PluginExecutor> = {}): PluginExecutor {
  return {
    isPluginActive: () => false,
    waitUntilReady: async () => {},
    loadZip: async () => ({ id: "stub" }),
    disable: () => {},
    waitUntilStopped: async () => {},
    ...overrides,
  };
}

function makeSession(
  options: {
    storage?: SettingsStorage;
    mounter?: PluginExecutor;
    registry?: PluginRegistryEntry[];
    restoreHostStorage?: (storage: Record<string, Record<string, unknown>> | undefined) => void;
  } = {},
): PluginSession {
  return new PluginSession({
    mounter: options.mounter ?? stubMounter(),
    registry: () => ({ version: 1, plugins: options.registry ?? [] }),
    registryUrl: () => "registry.json",
    ...(options.storage ? { storage: options.storage } : {}),
    ...(options.restoreHostStorage ? { restoreHostStorage: options.restoreHostStorage } : {}),
  });
}

beforeEach(() => {
  fetchZip.mockClear();
});

describe("PluginSession membership", () => {
  it("serializes concurrent writes without losing one", async () => {
    const storage = fakeStorage({ [ENABLED_KEY]: JSON.stringify(["a", "b", "c"]) });
    const session = makeSession({ storage });

    await Promise.all([session.setEnabled("a", false), session.setEnabled("c", false)]);

    expect(session.enabled).toEqual(["b"]);
  });

  it("replaces the whole list through reconcile", async () => {
    const storage = fakeStorage({ [ENABLED_KEY]: JSON.stringify(["old"]) });
    const session = makeSession({ storage });

    await session.reconcile(["new-1", "new-2"]);

    expect(session.enabled).toEqual(["new-1", "new-2"]);
  });

  it("notifies subscribers until they unsubscribe", async () => {
    const session = makeSession();
    const seen: string[][] = [];
    const off = session.subscribe((snapshot) => seen.push(snapshot.enabled));
    await session.reconcile(["x"]);
    off();
    await session.reconcile(["y"]);
    expect(seen).toEqual([["x"]]);
  });

  it("knows whether a list was ever stored", () => {
    expect(makeSession({ storage: fakeStorage() }).hasStoredList()).toBe(false);
    expect(makeSession({ storage: fakeStorage({ [ENABLED_KEY]: "[]" }) }).hasStoredList()).toBe(
      true,
    );
  });

  it("survives unavailable storage", async () => {
    const session = makeSession({
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("quota");
        },
      },
    });
    await expect(session.reconcile(["a"])).resolves.toBeUndefined();
  });

  it("derives a view and snapshot for the UI", async () => {
    const storage = fakeStorage({ [ENABLED_KEY]: JSON.stringify(["p"]) });
    const session = makeSession({ storage });

    expect(session.view("p")).toMatchObject({ id: "p", enabled: true, status: "enabled" });
    expect(session.snapshot().views["p"]?.enabled).toBe(true);
  });

  it("flush waits for queued membership writes", async () => {
    const session = makeSession();
    const pending = session.reconcile(["x"]);
    await session.flush();
    expect(session.enabled).toEqual(["x"]);
    await pending;
  });

  it("keeps session-only attaches out of snapshots and saves", async () => {
    const storage = fakeStorage();
    const active = new Set<string>();
    const session = makeSession({
      storage,
      mounter: stubMounter({
        isPluginActive: (id) => active.has(id),
        loadZip: async () => {
          active.add("session-only");
          return { id: "session-only" };
        },
        disable: (id) => active.delete(id),
      }),
    });

    await session.attach("session-only", new ArrayBuffer(8), { persist: false });

    expect(active.has("session-only")).toBe(true);
    expect(storage.map.has(ENABLED_KEY)).toBe(false);
    expect(session.snapshot().enabled).toEqual([]);
    expect(session.enabledForSave()).toEqual([]);
    expect(session.view("session-only")).toMatchObject({ enabled: false, running: true });

    await session.detach("session-only", "done");
    expect(active.has("session-only")).toBe(false);
    expect(session.view("session-only").running).toBe(false);
  });

  it("keeps session-only registry ids out of durable membership", async () => {
    const storage = fakeStorage({
      [ENABLED_KEY]: JSON.stringify(["session-only", "durable"]),
    });
    const active = new Set<string>();
    const loads: string[] = [];
    let nextMount = "";
    const registry = [{ ...entry("session-only"), sessionOnly: true }, entry("durable")];
    const session = makeSession({
      storage,
      registry,
      mounter: stubMounter({
        isPluginActive: (id) => active.has(id),
        loadZip: async () => {
          loads.push(nextMount);
          active.add(nextMount);
          return { id: nextMount };
        },
        disable: (id) => active.delete(id),
      }),
    });

    nextMount = "durable";
    expect(await session.boot({ version: 1, plugins: registry })).toEqual(["durable"]);
    expect(loads).toEqual(["durable"]);
    expect(JSON.parse(storage.map.get(ENABLED_KEY) ?? "[]")).toEqual(["durable"]);
    expect(session.enabledForSave()).toEqual(["durable"]);

    // The tutorial still mounts it for the session, without writing the key.
    nextMount = "session-only";
    await session.attach("session-only", new ArrayBuffer(8), { persist: false });
    expect(active.has("session-only")).toBe(true);
    expect(JSON.parse(storage.map.get(ENABLED_KEY) ?? "[]")).toEqual(["durable"]);
  });

  it("filters session-only ids out of a saved enabled list on resume", async () => {
    const storage = fakeStorage({ [ENABLED_KEY]: JSON.stringify(["session-only"]) });
    const session = makeSession({
      storage,
      registry: [{ ...entry("session-only"), sessionOnly: true }, entry("durable")],
    });

    await session.resume({ enabledPlugins: ["session-only", "durable"] });

    expect(session.enabled).toEqual(["durable"]);
  });

  it("persists an attach unless told otherwise", async () => {
    const storage = fakeStorage();
    const session = makeSession({
      storage,
      mounter: stubMounter({ loadZip: async () => ({ id: "persisted" }) }),
    });

    await session.attach("persisted", new ArrayBuffer(8));

    expect(JSON.parse(storage.map.get(ENABLED_KEY) ?? "[]")).toEqual(["persisted"]);
  });

  it("attach rejects a package whose manifest id differs", async () => {
    const session = makeSession({
      mounter: stubMounter({ loadZip: async () => ({ id: "impostor" }) }),
    });

    await expect(
      session.attach("expected", new ArrayBuffer(8), { persist: false }),
    ).rejects.toThrow("plugin package id mismatch");
    expect(session.isEnabled("expected")).toBe(false);
  });
});

describe("PluginSession operations", () => {
  it("verifies a plugin once when two calls race", async () => {
    const session = makeSession();
    const plugin = entry("race-verify");
    const [a, b] = await Promise.all([session.verify(plugin), session.verify(plugin)]);
    expect(fetchZip).toHaveBeenCalledTimes(1);
    expect([a, b]).toEqual([true, true]);
  });

  it("onboards a plugin once when two calls race, and remembers membership", async () => {
    const plugin = entry("race-onboard");
    let release: (() => void) | undefined;
    const loadZip = vi.fn(
      () =>
        new Promise<{ id: string }>((resolve) => {
          release = () => resolve({ id: plugin.id });
        }),
    );
    const session = makeSession({
      mounter: stubMounter({ loadZip }),
      registry: [plugin],
    });
    await session.verify(plugin);

    const first = session.onboard(plugin);
    const second = session.onboard(plugin);
    await vi.waitFor(() => expect(loadZip).toHaveBeenCalledTimes(1));

    release!();
    await Promise.all([first, second]);
    expect(session.isEnabled(plugin.id)).toBe(true);
    expect(session.view(plugin.id).reason).toBe("");
  });

  it("reconciles the mounted set to the wanted ids", async () => {
    const active = new Set(["drop"]);
    const disabled: string[] = [];
    const session = makeSession({
      registry: [entry("keep"), entry("drop")],
      mounter: stubMounter({
        isPluginActive: (id) => active.has(id),
        loadZip: async () => {
          active.add("keep");
          return { id: "keep" };
        },
        disable: (id) => {
          disabled.push(id);
          active.delete(id);
        },
      }),
    });

    await session.reconcile(["keep"]);

    expect([...active]).toEqual(["keep"]);
    expect(disabled).toEqual(["drop"]);
    expect(session.enabled).toEqual(["keep"]);
  });

  it("shuts down every mounted registry plugin and awaits it", async () => {
    const active = new Set(["a", "b", "outside"]);
    const disabled: string[] = [];
    const stopped: string[] = [];
    const session = makeSession({
      registry: [entry("a"), entry("b")],
      mounter: stubMounter({
        isPluginActive: (id) => active.has(id),
        disable: (id) => {
          disabled.push(id);
          active.delete(id);
        },
        waitUntilStopped: async (id) => {
          stopped.push(id);
        },
      }),
    });

    await session.shutdownAll();

    expect(disabled.sort()).toEqual(["a", "b"]);
    expect(stopped.sort()).toEqual(["a", "b"]);
  });

  it("also shuts down mounted plugins the registry forgot when the host lists them", async () => {
    const active = new Set(["known", "orphan"]);
    const disabled: string[] = [];
    const session = makeSession({
      registry: [entry("known")],
      mounter: stubMounter({
        isPluginActive: (id) => active.has(id),
        listPlugins: () => [...active].map((id) => ({ id, active: true })),
        disable: (id) => {
          disabled.push(id);
          active.delete(id);
        },
      }),
    });

    await session.shutdownAll();

    expect(disabled.sort()).toEqual(["known", "orphan"]);
  });

  it("derives running from the host, so a fresh onboard reads ready", async () => {
    const plugin = entry("derive-running");
    const active = new Set<string>();
    const session = makeSession({
      registry: [plugin],
      mounter: stubMounter({
        isPluginActive: (id) => active.has(id),
        loadZip: async () => {
          active.add(plugin.id);
          return { id: plugin.id };
        },
      }),
    });

    await session.verify(plugin);
    await session.onboard(plugin);

    expect(session.view(plugin.id)).toMatchObject({ running: true, status: "ready" });
  });

  it("reconciles active plugins the registry no longer knows", async () => {
    const active = new Set(["orphan"]);
    const session = makeSession({
      registry: [],
      mounter: stubMounter({
        isPluginActive: (id) => active.has(id),
        listPlugins: () => [...active].map((id) => ({ id, active: true })),
        disable: (id) => active.delete(id),
      }),
    });

    await session.reconcile([]);

    expect(active.size).toBe(0);
  });

  it("keeps saved membership for ids the registry no longer has", async () => {
    const storage = fakeStorage({ [ENABLED_KEY]: JSON.stringify(["ghost"]) });
    const session = makeSession({ storage, registry: [] });

    await session.reconcile(["ghost"]);

    expect(session.enabled).toEqual(["ghost"]);
  });

  it("resumes by stopping, restoring storage, then mounting the saved list", async () => {
    const events: string[] = [];
    let restored: Record<string, Record<string, unknown>> | undefined;
    const active = new Set(["resume-old"]);
    const session = makeSession({
      registry: [entry("resume-keep")],
      storage: fakeStorage({ [ENABLED_KEY]: JSON.stringify(["resume-local"]) }),
      restoreHostStorage: (storage) => {
        events.push("restore");
        restored = storage;
      },
      mounter: stubMounter({
        isPluginActive: (id) => active.has(id),
        listPlugins: () => [...active].map((id) => ({ id, active: true })),
        disable: (id) => {
          events.push(`disable:${id}`);
          active.delete(id);
        },
        waitUntilStopped: async (id) => {
          events.push(`stopped:${id}`);
        },
        loadZip: async () => {
          events.push("mount");
          active.add("resume-keep");
          return { id: "resume-keep" };
        },
      }),
    });

    await session.resume({
      enabledPlugins: ["resume-keep"],
      hostStorage: { "resume-keep": { token: "saved" } },
    });

    expect(events.indexOf("stopped:resume-old")).toBeLessThan(events.indexOf("restore"));
    expect(events.indexOf("restore")).toBeLessThan(events.indexOf("mount"));
    expect(restored).toEqual({ "resume-keep": { token: "saved" } });
    expect(session.enabled).toEqual(["resume-keep"]);
  });
});
