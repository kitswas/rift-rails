import { beforeEach, describe, expect, it, vi } from "vitest";
import { ENABLED_KEY, PluginSession } from "../src/game/pluginSession";
import type { PluginMounter, SettingsStorage } from "../src/game/pluginSession";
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

function stubMounter(overrides: Partial<PluginMounter> = {}): PluginMounter {
  return {
    isPluginActive: () => false,
    waitUntilReady: async () => {},
    loadZip: async () => ({}),
    disable: () => {},
    waitUntilStopped: async () => {},
    ...overrides,
  };
}

function makeSession(
  options: {
    storage?: SettingsStorage;
    mounter?: PluginMounter;
    registry?: PluginRegistryEntry[];
  } = {},
): PluginSession {
  return new PluginSession({
    mounter: options.mounter ?? stubMounter(),
    registry: () => ({ version: 1, plugins: options.registry ?? [] }),
    registryUrl: () => "registry.json",
    ...(options.storage ? { storage: options.storage } : {}),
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
        new Promise<unknown>((resolve) => {
          release = () => resolve({});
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
          return {};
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
});
