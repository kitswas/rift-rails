import { describe, expect, it, vi } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { GAME_DATA } from "../src/game/data";
import { Registry } from "../src/game/registry";
import { PLUGIN_STORAGE_BUDGET } from "../src/game/pluginStorageBudget";
import { SaveSystem, migratePayload, SAVE_VERSION } from "../src/game/save";
import type { StorageLike } from "../src/game/save";
import { Voyage } from "../src/game/voyage";

function makeVoyage() {
  const conduit = new ConduitDeck({
    runway: GAME_DATA.runway,
    sectorPoolCounts: GAME_DATA.sectorPoolCounts,
    waypointHubInterval: GAME_DATA.config.WAYPOINT_HUB_INTERVAL,
    adjectives: GAME_DATA.procedural.adjectives,
    nouns: GAME_DATA.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  return new Voyage(new Registry(), GAME_DATA.config, conduit);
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
    module: "None",
    carriage: "None",
    crew: "None",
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

  it("rejects hostStorage whose JSON exceeds the storage budget", () => {
    const hostStorage = { p: { big: "x".repeat(2 * 1024 * 1024) } };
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

  it("rejects a version above SAVE_VERSION", () => {
    expect(migratePayload({ ...validPayload(), version: SAVE_VERSION + 1 })).toBeNull();
  });

  it("rejects a version more than 10 above SAVE_VERSION", () => {
    expect(migratePayload({ ...validPayload(), version: SAVE_VERSION + 11 })).toBeNull();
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
    expect(voyage.state.hull).toBeLessThanOrEqual(GAME_DATA.config.MAX_HULL);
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

describe("SaveSystem legacy host storage", () => {
  it("truncates a 1.5 MB legacy payload on restore instead of rejecting it", () => {
    const storage = makeStorage();
    const voyage = makeVoyage();
    const legacy = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`plugin-${i}`, { blob: "x".repeat(50 * 1024) }]),
    );
    storage.map.set(
      SaveSystem.STORAGE_KEY,
      JSON.stringify({ ...validPayload(), hostStorage: legacy }),
    );
    let restored: Record<string, Record<string, unknown>> = {};
    const save = new SaveSystem({
      storage,
      voyage,
      restoreHostStorage: (value) => {
        restored = value;
      },
    });

    const loaded = save.load();
    expect(loaded).not.toBeNull();
    expect(Object.keys(loaded?.hostStorage ?? {})).toHaveLength(30);

    save.applyHostStorage(loaded?.hostStorage);

    const kept = Object.values(restored);
    const bytes = kept.reduce((sum, bag) => sum + JSON.stringify(bag).length, 0);
    expect(kept).toHaveLength(20);
    expect(bytes).toBeLessThanOrEqual(PLUGIN_STORAGE_BUDGET.maxBytesAll);
  });
});

describe("SaveSystem export/import", () => {
  it("round-trips a save through an exported file", () => {
    const source = makeStorage();
    source.map.set(SaveSystem.STORAGE_KEY, JSON.stringify(validPayload()));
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
    expect(storage.map.has(SaveSystem.STORAGE_KEY)).toBe(false);
  });
});

describe("SaveSystem save validation", () => {
  it("keeps the previous save and warns when the payload is invalid", () => {
    const storage = makeStorage();
    const voyage = makeVoyage();
    const warn = vi.fn();
    const save = new SaveSystem({ storage, voyage, warn });

    save.save();
    const previous = storage.map.get(SaveSystem.STORAGE_KEY);
    expect(previous).toBeDefined();

    voyage.state.fuel = -1;
    save.save();

    expect(storage.map.get(SaveSystem.STORAGE_KEY)).toBe(previous);
    expect(warn).toHaveBeenCalledTimes(1);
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
