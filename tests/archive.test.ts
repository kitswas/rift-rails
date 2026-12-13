import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { GAME_DATA } from "../src/game/data";
import { isRecord } from "../src/game/guards";
import { MAX_HOST_STORAGE_BYTES, MAX_PLUGIN_KEYS } from "../src/game/policy";
import { readRecords, RECORDS_KEY } from "../src/game/records";
import { Registry } from "../src/game/registry";
import { migratePayload, SAVE_VERSION, SaveSystem } from "../src/game/save";
import type { StorageLike } from "../src/game/save";
import { Voyage } from "../src/game/voyage";
import { validateVoyageSave } from "../src/game/voyageSave";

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
    seenCutscenes: [],
    storyProgress: {},
    pluginState: {},
    enabledPlugins: [],
    hostStorage: {},
    version: SAVE_VERSION,
  };
}

function without(payload: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  const copy = structuredClone(payload);
  for (const key of keys) delete copy[key];
  return copy;
}

const LEGACY_VERSION = 1;

// Frozen copy of the acceptance rule at extraction time (isValidPayload +
// migrate). It deliberately does not call the production migration: a change
// in archive.ts must make this characterization fail.
function legacyAccept(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  if (payload["version"] !== undefined && payload["version"] !== LEGACY_VERSION) return false;
  const cloned = structuredClone(payload);
  cloned["pluginState"] ??= {};
  cloned["storyProgress"] ??= {};
  cloned["completedMissions"] ??= [];
  cloned["difficulty"] ??= "normal";
  if (!validateVoyageSave(cloned)) return false;
  const hostStorage = cloned["hostStorage"];
  if (hostStorage !== undefined) {
    if (!isRecord(hostStorage) || Object.keys(hostStorage).length > MAX_PLUGIN_KEYS) return false;
    for (const bag of Object.values(hostStorage)) {
      if (!isRecord(bag)) return false;
    }
    try {
      if ((JSON.stringify(hostStorage) ?? "").length > MAX_HOST_STORAGE_BYTES) return false;
    } catch {
      return false;
    }
  }
  return true;
}

const BIG_HOST_STORAGE = Object.fromEntries(
  Array.from({ length: 30 }, (_, i) => [`plugin-${i}`, { blob: "x".repeat(50 * 1024) }]),
);

const FULL_BAG_COUNT = Object.fromEntries(
  Array.from({ length: MAX_PLUGIN_KEYS }, (_, i) => [`plugin-${i}`, { melts: 1 }]),
);

const fixtures: Array<[string, unknown, boolean]> = [
  ["a v1 payload with version", validPayload(), true],
  ["a v1 payload without version", without(validPayload(), "version"), true],
  [
    "a v1 payload without difficulty, pluginState, storyProgress or completedMissions",
    without(validPayload(), "difficulty", "pluginState", "storyProgress", "completedMissions"),
    true,
  ],
  [
    "a v1 payload with ~1.5 MB of host storage",
    { ...validPayload(), hostStorage: BIG_HOST_STORAGE },
    true,
  ],
  [
    "a v1 payload with the full host storage bag count",
    { ...validPayload(), hostStorage: FULL_BAG_COUNT },
    true,
  ],
  [
    "a v1 payload whose enabledPlugins is not an array",
    { ...validPayload(), enabledPlugins: "rift-salvager" },
    true,
  ],
  [
    "a v1 payload with non-string enabledPlugins",
    { ...validPayload(), enabledPlugins: ["rift-salvager", 7] },
    true,
  ],
  [
    "a v1 payload with a malformed difficulty",
    { ...validPayload(), difficulty: "nightmare" },
    false,
  ],
  [
    "a v1 payload with a malformed mentor marker",
    { ...validPayload(), tutorialInProgress: "yes" },
    true,
  ],
  [
    "a v1 payload with a non-record host storage bag",
    { ...validPayload(), hostStorage: { p: "x" } },
    false,
  ],
];

describe("legacy acceptance (frozen)", () => {
  it.each(fixtures)("%s", (name, payload, accepted) => {
    expect(legacyAccept(payload), name).toBe(accepted);
    expect(migratePayload(payload) !== null, name).toBe(accepted);
  });

  it("keeps the ~1.5 MB host storage fixture inside the legacy ceiling", () => {
    const bytes = JSON.stringify(BIG_HOST_STORAGE).length;
    expect(bytes).toBeGreaterThan(1.4 * 1024 * 1024);
    expect(bytes).toBeLessThanOrEqual(MAX_HOST_STORAGE_BYTES);
  });

  it("stamps defaults and the version on a migrated legacy payload", () => {
    const migrated = migratePayload(
      without(
        validPayload(),
        "version",
        "difficulty",
        "pluginState",
        "storyProgress",
        "completedMissions",
      ),
    );
    expect(migrated?.version).toBe(SAVE_VERSION);
    expect(migrated?.difficulty).toBe("normal");
    expect(migrated?.pluginState).toEqual({});
    expect(migrated?.storyProgress).toEqual({});
    expect(migrated?.completedMissions).toEqual([]);
    expect(migrated?.hostStorage).toEqual({});
  });

  it("sanitizes malformed enabledPlugins instead of rejecting the payload", () => {
    expect(migratePayload({ ...validPayload(), enabledPlugins: ["a", 7] })?.enabledPlugins).toEqual(
      ["a"],
    );
    expect(migratePayload({ ...validPayload(), enabledPlugins: "a" })?.enabledPlugins).toEqual([]);
  });

  it("keeps a malformed mentor marker loadable", () => {
    expect(migratePayload({ ...validPayload(), tutorialInProgress: "yes" })).not.toBeNull();
  });
});

describe("legacy ancillary storage (frozen)", () => {
  it("reads malformed records as empty", () => {
    const storage = makeStorage();
    storage.map.set(RECORDS_KEY, JSON.stringify({ bestWaypoint: -3, voyages: "many" }));
    expect(readRecords(storage)).toEqual({ bestWaypoint: 0, voyages: 0 });
  });

  it("drops malformed audio prefs", () => {
    const storage = makeStorage();
    storage.map.set(
      SaveSystem.AUDIO_KEY,
      JSON.stringify({ mode: "bogus", ambientSlider: 101, sfxSlider: -1, muted: "yes", extra: 1 }),
    );
    const save = new SaveSystem({ storage, voyage: makeVoyage() });
    expect(save.loadAudioPrefs()).toEqual({});
  });
});
