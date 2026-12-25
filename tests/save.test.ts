import { describe, expect, it, vi } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import { MAX_ARRAY_LEN, MAX_IMPORT_CHARS, PLUGIN_STORAGE_BUDGET } from "../src/game/policy";
import { SaveSystem } from "../src/game/save";
import { migratePayload, SAVE_VERSION, VoyageArchive } from "../src/game/archive";
import type { StorageLike } from "../src/game/archive";
import { AMBIENT_MODES } from "../src/game/types";
import { Voyage } from "../src/game/voyage";

function makeVoyage() {
  const conduit = new ConduitDeck({
    runway: TEST_CONTENT.runway,
    sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
    waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
    adjectives: TEST_CONTENT.procedural.adjectives,
    nouns: TEST_CONTENT.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  return new Voyage(
    new Registry(),
    TEST_CONTENT.config,
    conduit,
    new DifficultyModule({ presets: TEST_CONTENT.difficulties, config: TEST_CONTENT.config }),
  );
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

// A minimally valid persisted payload. Each rejection test below takes this
// and violates exactly one isValidPayload clause.
function validPayload(): Record<string, unknown> {
  return {
    jumpCount: 3,
    sectorBag: ["hunt"],
    hull: 16,
    fuel: 8,
    flux: 2,
    rep: 1,
    energy: 2,
    engineTier: 1,
    weaponTier: 0,
    modules: [],
    carriages: [],
    dimId: "hunt",
    dimName: "Wilds",
    isSurveyed: false,
    seenCutscenes: ["corvus-tutorial:wp1"],
    storyProgress: {},
    pluginState: { "corvus-tutorial": { melts: 2 } },
    enabledPlugins: ["rift-salvager"],
    hostStorage: { "rift-salvager": { melts: 2 } },
    version: SAVE_VERSION,
  };
}

describe("migratePayload rejection", () => {
  it("accepts a well-formed payload (sanity check)", () => {
    expect(migratePayload(validPayload())?.jumpCount).toBe(3);
  });

  it("defaults completedMissions for old saves and rejects non-string entries", () => {
    expect(migratePayload(validPayload())?.completedMissions).toEqual([]);
    expect(migratePayload({ ...validPayload(), completedMissions: ["m1", 7] })).toBeNull();
    expect(migratePayload({ ...validPayload(), completedMissions: "m1" })).toBeNull();
  });

  it("rejects jumpCount below 1", () => {
    expect(migratePayload({ ...validPayload(), jumpCount: 0 })).toBeNull();
  });

  it("rejects negative hull", () => {
    expect(migratePayload({ ...validPayload(), hull: -1 })).toBeNull();
  });

  it("rejects hull above 10000", () => {
    expect(migratePayload({ ...validPayload(), hull: 10001 })).toBeNull();
  });

  it("rejects negative fuel", () => {
    expect(migratePayload({ ...validPayload(), fuel: -1 })).toBeNull();
  });

  it("rejects negative flux", () => {
    expect(migratePayload({ ...validPayload(), flux: -1 })).toBeNull();
  });

  it("rejects negative rep", () => {
    expect(migratePayload({ ...validPayload(), rep: -1 })).toBeNull();
  });

  it("rejects energy above 10000", () => {
    expect(migratePayload({ ...validPayload(), energy: 10001 })).toBeNull();
  });

  it("rejects engineTier above 100", () => {
    expect(migratePayload({ ...validPayload(), engineTier: 101 })).toBeNull();
  });

  it("rejects weaponTier above 100", () => {
    expect(migratePayload({ ...validPayload(), weaponTier: 101 })).toBeNull();
  });

  it("rejects seenCutscenes that is not an array", () => {
    expect(migratePayload({ ...validPayload(), seenCutscenes: "wp1" })).toBeNull();
  });

  it("rejects seenCutscenes with non-string entries", () => {
    expect(migratePayload({ ...validPayload(), seenCutscenes: ["wp1", 7] })).toBeNull();
  });

  it("rejects sectorBag with non-string entries", () => {
    expect(migratePayload({ ...validPayload(), sectorBag: ["hunt", 42] })).toBeNull();
  });

  it("rejects pluginState that is not a record", () => {
    expect(migratePayload({ ...validPayload(), pluginState: ["x"] })).toBeNull();
  });

  it("rejects pluginState with more than 200 keys", () => {
    const pluginState = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`key-${i}`, i]));
    expect(migratePayload({ ...validPayload(), pluginState })).toBeNull();
  });

  it("rejects pluginState whose JSON exceeds 64KB", () => {
    const pluginState = { big: "x".repeat(64 * 1024 + 1) };
    expect(migratePayload({ ...validPayload(), pluginState })).toBeNull();
  });

  it("rejects hostStorage that is not a record of bags", () => {
    expect(migratePayload({ ...validPayload(), hostStorage: ["x"] })).toBeNull();
    expect(migratePayload({ ...validPayload(), hostStorage: { p: "x" } })).toBeNull();
  });

  it("rejects hostStorage whose JSON exceeds the live storage budget", () => {
    const hostStorage = { p: { big: "x".repeat(PLUGIN_STORAGE_BUDGET.maxBytesAll) } };
    expect(migratePayload({ ...validPayload(), hostStorage })).toBeNull();
  });

  it("rejects storyProgress with an unknown status string", () => {
    const storyProgress = {
      "fixture-plugin:lost-lantern": {
        status: "paused",
        nodeId: "signal",
        waiting: false,
        trace: [],
      },
    };
    expect(migratePayload({ ...validPayload(), storyProgress })).toBeNull();
  });

  it("rejects storyProgress whose trace exceeds 16 entries", () => {
    const storyProgress = {
      "fixture-plugin:lost-lantern": {
        status: "active",
        nodeId: "signal",
        waiting: false,
        trace: Array.from({ length: 17 }, (_, i) => ({
          nodeId: `n${i}`,
          choiceId: `c${i}`,
        })),
      },
    };
    expect(migratePayload({ ...validPayload(), storyProgress })).toBeNull();
  });

  it("rejects a malformed mission route", () => {
    const mission = {
      id: "m1",
      label: "Supply Run",
      steps: ["hunt"],
      index: 0,
      rewardFlux: 40,
      rewardRep: 1,
    };
    expect(migratePayload({ ...validPayload(), mission })).not.toBeNull();
    expect(
      migratePayload({ ...validPayload(), mission: { ...mission, steps: "hunt" } }),
    ).toBeNull();
    expect(migratePayload({ ...validPayload(), mission: { ...mission, index: -1 } })).toBeNull();
  });

  it("rejects pre-outfit payloads missing modules or carriages", () => {
    for (const field of ["modules", "carriages"] as const) {
      const legacy = { ...validPayload() };
      delete legacy[field];
      expect(migratePayload(legacy), field).toBeNull();
    }
  });

  it("rejects a version above SAVE_VERSION", () => {
    expect(migratePayload({ ...validPayload(), version: SAVE_VERSION + 1 })).toBeNull();
  });

  it("rejects a version more than 10 above SAVE_VERSION", () => {
    expect(migratePayload({ ...validPayload(), version: SAVE_VERSION + 11 })).toBeNull();
  });

  it("rejects non-record payloads without throwing", () => {
    for (const raw of [null, 42, "payload", true, []]) {
      expect(migratePayload(raw)).toBeNull();
    }
  });

  it("keeps enabledPlugins bounded, filtered and string-only", () => {
    const keep = (enabledPlugins: unknown): string[] | undefined =>
      migratePayload({ ...validPayload(), enabledPlugins })?.enabledPlugins;
    expect(keep(Array.from({ length: MAX_ARRAY_LEN }, () => "p"))).toHaveLength(MAX_ARRAY_LEN);
    expect(keep(Array.from({ length: MAX_ARRAY_LEN + 1 }, () => "p"))).toEqual([]);
    expect(keep("p")).toEqual([]);
    expect(keep(["a", 7])).toEqual(["a"]);
  });

  it("rejects a hostStorage value that is not a record of bags", () => {
    expect(migratePayload({ ...validPayload(), hostStorage: 42 })).toBeNull();
  });

  it("accepts hostStorage JSON at exactly the live storage ceiling", () => {
    const hostStorage = { p: { s: "x".repeat(PLUGIN_STORAGE_BUDGET.maxBytesAll - 14) } };
    expect(JSON.stringify(hostStorage)).toHaveLength(PLUGIN_STORAGE_BUDGET.maxBytesAll);
    expect(migratePayload({ ...validPayload(), hostStorage })).not.toBeNull();
  });

  it("defaults absent legacy fields", () => {
    const payload = validPayload();
    delete payload["pluginState"];
    delete payload["storyProgress"];
    delete payload["completedMissions"];
    delete payload["difficulty"];
    const migrated = migratePayload(payload);
    expect(migrated).not.toBeNull();
    expect(migrated?.pluginState).toEqual({});
    expect(migrated?.storyProgress).toEqual({});
    expect(migrated?.completedMissions).toEqual([]);
    expect(migrated?.difficulty).toBe("normal");
  });

  it("keeps a saved difficulty and plugin state", () => {
    const migrated = migratePayload({
      ...validPayload(),
      difficulty: "hard",
      pluginState: { p: 1 },
    });
    expect(migrated?.difficulty).toBe("hard");
    expect(migrated?.pluginState).toEqual({ p: 1 });
  });

  it("rejects hostStorage that cannot be serialized", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    expect(migratePayload({ ...validPayload(), hostStorage: { p: cyclic } })).toBeNull();
  });
});

describe("legacy voyage payload", () => {
  it("resumes a v1 payload without difficulty, clamping and truncating on read", () => {
    const voyage = makeVoyage();
    const legacy = { ...validPayload(), hull: 9_999, energy: 9_999 };
    delete (legacy as Record<string, unknown>)["difficulty"];

    const migrated = migratePayload(legacy);
    expect(migrated).not.toBeNull();

    voyage.loadState(migrated);
    expect(voyage.state.difficulty).toBe("normal");
    expect(voyage.state.hull).toBeLessThanOrEqual(TEST_CONTENT.config.MAX_HULL);
    // The empty test registry cannot resolve the saved Realm or sector ids.
    expect(voyage.state.dimId).toBe("hub");
    expect(voyage.state.dimName).toBe("Scrapyard Outpost");
    expect(voyage.state.sectorBag).toEqual([]);

    voyage.loadState({
      ...migrated,
      seenCutscenes: ["keep", 7],
    } as unknown as NonNullable<ReturnType<typeof migratePayload>>);
    expect(voyage.state.seenCutscenes).toEqual(["keep"]);
  });
});

describe("SaveSystem host storage budget", () => {
  it("rejects a 1.5 MB host storage payload instead of loading it", () => {
    const storage = makeStorage();
    const voyage = makeVoyage();
    const oversized = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`plugin-${i}`, { blob: "x".repeat(50 * 1024) }]),
    );
    storage.map.set(
      VoyageArchive.STORAGE_KEY,
      JSON.stringify({ ...validPayload(), hostStorage: oversized }),
    );
    const restore = vi.fn();
    const warn = vi.fn();
    const save = new SaveSystem({
      storage,
      voyage,
      restoreHostStorage: restore,
      warn,
    });

    expect(save.load()).toBeNull();
    expect(restore).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("SaveSystem export/import", () => {
  it("round-trips a save through an exported file", () => {
    const source = makeStorage();
    source.map.set(VoyageArchive.STORAGE_KEY, JSON.stringify(validPayload()));
    const sourceSave = new SaveSystem({ storage: source, voyage: makeVoyage() });
    const exported = sourceSave.exportSave();
    expect(exported).not.toBeNull();

    const target = makeStorage();
    const targetSave = new SaveSystem({ storage: target, voyage: makeVoyage() });
    expect(targetSave.importSave(exported ?? "")).toBe("ok");
    expect(targetSave.load()?.jumpCount).toBe(3);
    expect(targetSave.load()?.enabledPlugins).toEqual(["rift-salvager"]);
  });

  it("returns null when no save is archived", () => {
    const save = new SaveSystem({ storage: makeStorage(), voyage: makeVoyage() });
    expect(save.exportSave()).toBeNull();
  });

  it("rejects invalid and oversized files without writing", () => {
    const storage = makeStorage();
    const save = new SaveSystem({ storage, voyage: makeVoyage() });

    expect(save.importSave("{")).toBe("invalid");
    expect(save.importSave(JSON.stringify({ ...validPayload(), hull: -1 }))).toBe("invalid");
    expect(save.importSave("x".repeat(4 * 1024 * 1024 + 1))).toBe("too-large");
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(false);
  });
});

describe("SaveSystem save validation", () => {
  it("keeps the previous save and warns when the payload is invalid", () => {
    const storage = makeStorage();
    const voyage = makeVoyage();
    const warn = vi.fn();
    const save = new SaveSystem({ storage, voyage, warn });

    save.save();
    const previous = storage.map.get(VoyageArchive.STORAGE_KEY);
    expect(previous).toBeDefined();

    voyage.state.fuel = -1;
    save.save();

    expect(storage.map.get(VoyageArchive.STORAGE_KEY)).toBe(previous);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("warns instead of throwing when host storage cannot be cloned", () => {
    const storage = makeStorage();
    const warn = vi.fn();
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    const save = new SaveSystem({
      storage,
      voyage: makeVoyage(),
      getHostStorage: () => ({ p: cyclic }),
      warn,
    });

    expect(() => save.save()).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(false);
  });
});

describe("SaveSystem save/load round-trip", () => {
  it("returns the migrated payload with enabledPlugins and hostStorage", () => {
    const storage = makeStorage();
    const voyage = makeVoyage();
    const enabled = ["corvus-tutorial", "rift-salvager"];
    const hostStorage = { "rift-salvager": { melts: 2 } };
    const save = new SaveSystem({
      storage,
      voyage,
      getEnabledPlugins: () => enabled,
      getHostStorage: () => hostStorage,
    });
    save.save();

    const loaded = save.load();
    expect(loaded).not.toBeNull();
    expect(loaded?.version).toBe(SAVE_VERSION);
    expect(loaded?.enabledPlugins).toEqual(enabled);
    expect(loaded?.hostStorage).toEqual(hostStorage);
    expect(loaded?.jumpCount).toBe(voyage.state.jumpCount);
    expect(loaded?.pluginState).toEqual({});
    expect(loaded?.storyProgress).toEqual({});
    expect(loaded?.seenCutscenes).toEqual([]);
  });

  it("round-trips the tutorial marker and keeps hand-edited values loadable", () => {
    const storage = makeStorage();
    const voyage = makeVoyage();
    voyage.setTutorialInProgress(true);
    const save = new SaveSystem({ storage, voyage });
    save.save();
    expect(save.load()?.tutorialInProgress).toBe(true);

    // A tampered marker must not invalidate the archive; restore falls back to false.
    const tampered = migratePayload({ ...validPayload(), tutorialInProgress: "yes" });
    if (!tampered) throw new Error("expected the marker to stay loadable");
    voyage.setTutorialInProgress(true);
    voyage.loadState(tampered);
    expect(voyage.state.tutorialInProgress).toBe(false);
  });
});

describe("SaveSystem plugin state", () => {
  it("persists live plugin state", () => {
    const storage = makeStorage();
    const voyage = makeVoyage();
    voyage.state.pluginState = { fixture: { melts: 2 } };
    const save = new SaveSystem({ storage, voyage });
    save.save();
    expect(new SaveSystem({ storage, voyage }).load()?.pluginState).toEqual({
      fixture: { melts: 2 },
    });
  });

  it("saves an empty enabledPlugins list when no provider is given", () => {
    const storage = makeStorage();
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    save.save();
    expect(save.load()?.enabledPlugins).toEqual([]);
  });
});

describe("SaveSystem optional dependencies", () => {
  it("skips an invalid auto-save without a warn handler", () => {
    const storage = makeStorage();
    const voyage = makeVoyage();
    const save = new SaveSystem({ storage, voyage });
    voyage.state.fuel = -1;
    expect(() => save.save()).not.toThrow();
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(false);
  });

  it("warns instead of throwing when the archive cannot be written", () => {
    const storage = makeStorage();
    storage.setItem = () => {
      throw new Error("quota");
    };
    const warn = vi.fn();
    const save = new SaveSystem({ storage, voyage: makeVoyage(), warn });
    expect(() => save.save()).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("reports write-failed when an import cannot be written", () => {
    const storage = makeStorage();
    storage.setItem = () => {
      throw new Error("quota");
    };
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    expect(save.importSave(JSON.stringify(validPayload()))).toBe("write-failed");
  });

  it("warns optionally when the archive cannot be written", () => {
    const storage = makeStorage();
    storage.setItem = () => {
      throw new Error("quota");
    };
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    expect(() => save.save()).not.toThrow();
  });
});

describe("SaveSystem applyHostStorage", () => {
  it("ignores missing and non-record storage", () => {
    const restore = vi.fn();
    const save = new SaveSystem({
      storage: makeStorage(),
      voyage: makeVoyage(),
      restoreHostStorage: restore,
    });
    save.applyHostStorage(null);
    save.applyHostStorage(undefined);
    save.applyHostStorage([] as unknown as Record<string, Record<string, unknown>>);
    expect(restore).not.toHaveBeenCalled();
  });

  it("does nothing when no restore callback is configured", () => {
    const save = new SaveSystem({ storage: makeStorage(), voyage: makeVoyage() });
    expect(() => save.applyHostStorage({ p: { a: 1 } })).not.toThrow();
  });

  it("warns only when the host budget drops storage", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const save = new SaveSystem({
        storage: makeStorage(),
        voyage: makeVoyage(),
        restoreHostStorage: () => {},
      });
      save.applyHostStorage({ p: { small: 1 } });
      expect(warn).not.toHaveBeenCalled();
      const oversized = Object.fromEntries(
        Array.from({ length: 30 }, (_, i) => [`plugin-${i}`, { blob: "x".repeat(50 * 1024) }]),
      );
      save.applyHostStorage(oversized);
      expect(warn).toHaveBeenCalledWith(
        "[rift-rails:plugins]",
        expect.stringContaining("truncated"),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe("SaveSystem load and export failures", () => {
  it("returns null without warning when no save is archived", () => {
    const warn = vi.fn();
    const save = new SaveSystem({ storage: makeStorage(), voyage: makeVoyage(), warn });
    expect(save.load()).toBeNull();
    expect(save.exportSave()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns and returns null when the archived save is unreadable", () => {
    const storage = makeStorage();
    storage.map.set(VoyageArchive.STORAGE_KEY, "{");
    const warn = vi.fn();
    const save = new SaveSystem({ storage, voyage: makeVoyage(), warn });
    expect(save.load()).toBeNull();
    expect(save.exportSave()).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it("warns and returns null for an unsupported payload shape", () => {
    const storage = makeStorage();
    storage.map.set(VoyageArchive.STORAGE_KEY, JSON.stringify({ version: 99 }));
    const warn = vi.fn();
    const save = new SaveSystem({ storage, voyage: makeVoyage(), warn });
    expect(save.load()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("accepts an import at exactly the import size limit", () => {
    const storage = makeStorage();
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    const base = JSON.stringify(validPayload());
    const padded = base + " ".repeat(MAX_IMPORT_CHARS - base.length);
    expect(padded).toHaveLength(MAX_IMPORT_CHARS);
    expect(save.importSave(padded)).toBe("ok");
  });

  it("tracks and clears the archive", () => {
    const storage = makeStorage();
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    expect(save.hasSave()).toBe(false);
    save.save();
    expect(save.hasSave()).toBe(true);
    save.clear();
    expect(save.hasSave()).toBe(false);
  });

  it("returns null for an unsupported shape without a warn handler", () => {
    const storage = makeStorage();
    storage.map.set(VoyageArchive.STORAGE_KEY, JSON.stringify({ version: 99 }));
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    expect(save.load()).toBeNull();
  });

  it("returns null for an unreadable export without a warn handler", () => {
    const storage = makeStorage();
    storage.map.set(VoyageArchive.STORAGE_KEY, "{");
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    expect(save.exportSave()).toBeNull();
  });

  it("tolerates storage failures on clear and hasSave", () => {
    const storage = makeStorage();
    storage.removeItem = () => {
      throw new Error("gone");
    };
    storage.getItem = () => {
      throw new Error("gone");
    };
    const warn = vi.fn();
    const save = new SaveSystem({ storage, voyage: makeVoyage(), warn });
    expect(() => save.clear()).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(save.hasSave()).toBe(false);
  });

  it("clears without a warn handler when storage fails", () => {
    const storage = makeStorage();
    storage.removeItem = () => {
      throw new Error("gone");
    };
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    expect(() => save.clear()).not.toThrow();
  });
});

describe("SaveSystem loadOrDiscard", () => {
  it("discards an unreadable archive so Continue stays hidden", () => {
    const storage = makeStorage();
    storage.map.set(VoyageArchive.STORAGE_KEY, "{");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const save = new SaveSystem({ storage, voyage: makeVoyage() });
      expect(save.loadOrDiscard()).toBeNull();
      expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(false);
      expect(warn).toHaveBeenCalledWith(
        "[rift-rails:archive]",
        "deleting unreadable save: invalid JSON",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps a readable archive and returns its document", () => {
    const storage = makeStorage();
    storage.map.set(VoyageArchive.STORAGE_KEY, JSON.stringify(validPayload()));
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    expect(save.loadOrDiscard()?.jumpCount).toBe(3);
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(true);
  });
});

describe("SaveSystem saveAsync", () => {
  it("coalesces concurrent saves and saves once even if the cap fires late", async () => {
    const storage = makeStorage();
    const writes: string[] = [];
    const setItem = storage.setItem;
    storage.setItem = (key, value) => {
      writes.push(key);
      setItem(key, value);
    };
    let idleResolve!: () => void;
    const idle = new Promise<void>((resolve) => {
      idleResolve = resolve;
    });
    const timers: Array<() => void> = [];
    const save = new SaveSystem({
      storage,
      voyage: makeVoyage(),
      setTimeoutFn: (cb) => timers.push(cb),
      waitForIdle: () => idle,
    });
    const first = save.saveAsync();
    expect(save.saveAsync()).toBe(first);
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(false);
    idleResolve();
    await first;
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(true);
    // The safety cap later fires after the save already settled: it must not save twice.
    timers[0]!();
    expect(writes).toHaveLength(1);
  });

  it("does not strand the queue when an injected timer fires synchronously", async () => {
    const storage = makeStorage();
    const save = new SaveSystem({
      storage,
      voyage: makeVoyage(),
      setTimeoutFn: (cb) => {
        cb();
        return 1;
      },
    });
    await save.saveAsync();
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(true);

    storage.map.delete(VoyageArchive.STORAGE_KEY);
    await save.saveAsync();
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(true);
  });

  it("waits for idle when no timer is injected", async () => {
    const storage = makeStorage();
    const save = new SaveSystem({
      storage,
      voyage: makeVoyage(),
      waitForIdle: () => Promise.resolve(),
    });
    await save.saveAsync();
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(true);
  });

  it("schedules the zero-delay fallback after the safety cap", () => {
    const storage = makeStorage();
    const timers: Array<() => void> = [];
    const save = new SaveSystem({
      storage,
      voyage: makeVoyage(),
      setTimeoutFn: (cb) => timers.push(cb),
    });
    void save.saveAsync();
    expect(timers).toHaveLength(2);
    timers[1]!();
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(true);
  });

  it("falls back to real timers when no scheduler is injected", async () => {
    vi.useFakeTimers();
    try {
      const cappedStorage = makeStorage();
      const capped = new SaveSystem({
        storage: cappedStorage,
        voyage: makeVoyage(),
        waitForIdle: () => new Promise<void>(() => {}),
      });
      void capped.saveAsync();
      await vi.advanceTimersByTimeAsync(2000);
      expect(cappedStorage.map.has(VoyageArchive.STORAGE_KEY)).toBe(true);

      const deferredStorage = makeStorage();
      const deferred = new SaveSystem({ storage: deferredStorage, voyage: makeVoyage() });
      void deferred.saveAsync();
      await vi.advanceTimersByTimeAsync(0);
      expect(deferredStorage.map.has(VoyageArchive.STORAGE_KEY)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SaveSystem audio prefs", () => {
  it("round-trips explicit prefs and drops unknown fields", () => {
    const storage = makeStorage();
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    for (const mode of AMBIENT_MODES) {
      save.saveAudioPrefs({ mode });
      expect(save.loadAudioPrefs()).toEqual({ mode });
    }
    save.saveAudioPrefs({ mode: "none", ambientSlider: 0, sfxSlider: 100, muted: true });
    expect(save.loadAudioPrefs()).toEqual({
      mode: "none",
      ambientSlider: 0,
      sfxSlider: 100,
      muted: true,
    });
    storage.map.set(
      SaveSystem.AUDIO_KEY,
      JSON.stringify({ mode: "bogus", ambientSlider: 101, sfxSlider: -1, muted: "yes", extra: 1 }),
    );
    expect(save.loadAudioPrefs()).toEqual({});
  });

  it("uses the sound snapshot when no prefs are passed", () => {
    const storage = makeStorage();
    const save = new SaveSystem({
      storage,
      voyage: makeVoyage(),
      sound: { prefsSnapshot: () => ({ muted: true }) },
    });
    save.saveAudioPrefs();
    expect(save.loadAudioPrefs()).toEqual({ muted: true });
  });

  it("does nothing without prefs and tolerates unreadable storage", () => {
    const storage = makeStorage();
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    save.saveAudioPrefs();
    expect(storage.map.has(SaveSystem.AUDIO_KEY)).toBe(false);
    storage.map.set(SaveSystem.AUDIO_KEY, "not json");
    expect(save.loadAudioPrefs()).toBeNull();
    storage.map.set(SaveSystem.AUDIO_KEY, "42");
    expect(save.loadAudioPrefs()).toBeNull();
  });
});

describe("SaveSystem storage keys", () => {
  it("keeps the persisted keys stable for existing saves", () => {
    expect(VoyageArchive.STORAGE_KEY).toBe("rift_rails_auto_save");
    expect(SaveSystem.AUDIO_KEY).toBe("rift_rails_audio_prefs");
  });
});
