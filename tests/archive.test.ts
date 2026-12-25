import { describe, expect, it, vi } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { TEST_CONTENT } from "./helpers/content";
import { isRecord } from "../src/game/guards";
import { MAX_IMPORT_CHARS, PLUGIN_STORAGE_BUDGET } from "../src/game/policy";
import { readRecords, RECORDS_KEY } from "../src/game/records";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import { migratePayload, SAVE_VERSION, VoyageArchive } from "../src/game/archive";
import type { PersistedPayload, StorageLike } from "../src/game/archive";
import { SaveSystem } from "../src/game/save";
import { Voyage } from "../src/game/voyage";
import { validateVoyageSave } from "../src/game/voyageSave";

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

const V1 = 1;

// Copy of the v1 acceptance rule (isValidPayload + migrate) against the live
// host budget. It deliberately does not call the production migration: a
// change in archive.ts must make this characterization fail.
function acceptsV1(payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  if (payload["version"] !== undefined && payload["version"] !== V1) return false;
  const cloned = structuredClone(payload);
  cloned["pluginState"] ??= {};
  cloned["storyProgress"] ??= {};
  cloned["completedMissions"] ??= [];
  cloned["difficulty"] ??= "normal";
  if (!validateVoyageSave(cloned)) return false;
  const hostStorage = cloned["hostStorage"];
  if (hostStorage !== undefined) {
    if (!isRecord(hostStorage)) return false;
    for (const bag of Object.values(hostStorage)) {
      if (!isRecord(bag)) return false;
    }
    try {
      if ((JSON.stringify(hostStorage) ?? "").length > PLUGIN_STORAGE_BUDGET.maxBytesAll) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

const BIG_HOST_STORAGE = Object.fromEntries(
  Array.from({ length: 30 }, (_, i) => [`plugin-${i}`, { blob: "x".repeat(50 * 1024) }]),
);

const MANY_BAGS = Object.fromEntries(
  Array.from({ length: 200 }, (_, i) => [`plugin-${i}`, { melts: 1 }]),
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
    "a v1 payload with host storage above the live budget",
    { ...validPayload(), hostStorage: BIG_HOST_STORAGE },
    false,
  ],
  [
    "a v1 payload with many small host storage bags",
    { ...validPayload(), hostStorage: MANY_BAGS },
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
  ["a pre-outfit payload without modules", without(validPayload(), "modules"), false],
  ["a pre-outfit payload without carriages", without(validPayload(), "carriages"), false],
];

describe("v1 acceptance (frozen)", () => {
  it.each(fixtures)("%s", (name, payload, accepted) => {
    expect(acceptsV1(payload), name).toBe(accepted);
    expect(migratePayload(payload) !== null, name).toBe(accepted);
  });

  it("rejects the ~1.5 MB host storage fixture above the live budget", () => {
    const bytes = JSON.stringify(BIG_HOST_STORAGE).length;
    expect(bytes).toBeGreaterThan(PLUGIN_STORAGE_BUDGET.maxBytesAll);
  });

  it("stamps defaults and the version on a versionless payload", () => {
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

function archiveWith(raw?: string): VoyageArchive {
  const storage = makeStorage();
  if (raw !== undefined) storage.map.set(VoyageArchive.STORAGE_KEY, raw);
  return new VoyageArchive({ storage });
}

function document(): PersistedPayload {
  return validPayload() as unknown as PersistedPayload;
}

describe("VoyageArchive read", () => {
  it("reports a missing document", () => {
    expect(archiveWith().read()).toEqual({ status: "missing" });
  });

  it("reports invalid JSON as corrupt", () => {
    expect(archiveWith("{").read().status).toBe("corrupt");
  });

  it("reports non-record JSON as corrupt", () => {
    expect(archiveWith(JSON.stringify([1, 2])).read().status).toBe("corrupt");
    expect(archiveWith(JSON.stringify(42)).read().status).toBe("corrupt");
  });

  it("reports a newer version as unsupported", () => {
    expect(archiveWith(JSON.stringify({ ...validPayload(), version: 2 })).read()).toEqual({
      status: "unsupported-version",
      found: 2,
    });
  });

  it("reads a versioned v1 document", () => {
    const result = archiveWith(JSON.stringify(validPayload())).read();
    if (result.status !== "ok") throw new Error("expected an ok read");
    expect(result.document.version).toBe(SAVE_VERSION);
    expect(result.document.jumpCount).toBe(3);
  });

  it("reads a versionless v1 document and stamps the defaults", () => {
    const payload = without(
      validPayload(),
      "version",
      "difficulty",
      "pluginState",
      "storyProgress",
      "completedMissions",
    );
    const result = archiveWith(JSON.stringify(payload)).read();
    if (result.status !== "ok") throw new Error("expected an ok read");
    expect(result.document.version).toBe(SAVE_VERSION);
    expect(result.document.difficulty).toBe("normal");
    expect(result.document.pluginState).toEqual({});
    expect(result.document.storyProgress).toEqual({});
    expect(result.document.completedMissions).toEqual([]);
    expect(result.document.hostStorage).toEqual({});
  });
});

describe("VoyageArchive write", () => {
  it("writes a valid document", () => {
    const storage = makeStorage();
    const archive = new VoyageArchive({ storage });
    expect(archive.write(document())).toBe("ok");
    expect(archive.hasDocument()).toBe(true);
    expect(archive.read().status).toBe("ok");
  });

  it("leaves the previous document untouched when the new one is invalid", () => {
    const storage = makeStorage();
    const archive = new VoyageArchive({ storage });
    expect(archive.write(document())).toBe("ok");
    const previous = storage.map.get(VoyageArchive.STORAGE_KEY);
    expect(archive.write({ ...validPayload(), hull: -1 } as unknown as PersistedPayload)).toBe(
      "invalid",
    );
    expect(storage.map.get(VoyageArchive.STORAGE_KEY)).toBe(previous);
  });

  it("returns write-failed without throwing when storage rejects the write", () => {
    const storage = makeStorage();
    storage.setItem = () => {
      throw new Error("quota");
    };
    const warn = vi.fn();
    const archive = new VoyageArchive({ storage, warn });
    expect(archive.write(document())).toBe("write-failed");
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("VoyageArchive export/import", () => {
  it("round-trips a document through an exported file", () => {
    const source = makeStorage();
    source.map.set(
      VoyageArchive.STORAGE_KEY,
      JSON.stringify({
        ...validPayload(),
        enabledPlugins: ["rift-salvager"],
        hostStorage: { "rift-salvager": { melts: 2 } },
      }),
    );
    const exported = new VoyageArchive({ storage: source }).exportDocument();
    expect(exported).not.toBeNull();

    const target = makeStorage();
    const archive = new VoyageArchive({ storage: target });
    expect(archive.importDocument(exported ?? "")).toBe("ok");
    const result = archive.read();
    if (result.status !== "ok") throw new Error("expected an ok read");
    expect(result.document.jumpCount).toBe(3);
    expect(result.document.enabledPlugins).toEqual(["rift-salvager"]);
    expect(result.document.hostStorage).toEqual({ "rift-salvager": { melts: 2 } });
  });

  it("exports nothing from an empty archive", () => {
    expect(new VoyageArchive({ storage: makeStorage() }).exportDocument()).toBeNull();
  });

  it("rejects invalid and oversized imports without writing", () => {
    const storage = makeStorage();
    const archive = new VoyageArchive({ storage });
    expect(archive.importDocument("{")).toBe("invalid");
    expect(archive.importDocument("x".repeat(MAX_IMPORT_CHARS + 1))).toBe("too-large");
    expect(storage.map.has(VoyageArchive.STORAGE_KEY)).toBe(false);
  });
});

describe("VoyageArchive clear and presence", () => {
  it("tracks and clears the document", () => {
    const storage = makeStorage();
    const archive = new VoyageArchive({ storage });
    expect(archive.hasDocument()).toBe(false);
    expect(archive.write(document())).toBe("ok");
    expect(archive.hasDocument()).toBe(true);
    archive.clear();
    expect(archive.hasDocument()).toBe(false);
  });

  it("warns instead of throwing when storage fails", () => {
    const storage = makeStorage();
    storage.removeItem = () => {
      throw new Error("gone");
    };
    storage.getItem = () => {
      throw new Error("gone");
    };
    const warn = vi.fn();
    const archive = new VoyageArchive({ storage, warn });
    expect(() => archive.clear()).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(archive.hasDocument()).toBe(false);
  });
});

describe("VoyageArchive read cache", () => {
  function countingArchive(raw?: string) {
    const storage = makeStorage();
    if (raw !== undefined) storage.map.set(VoyageArchive.STORAGE_KEY, raw);
    let reads = 0;
    const getItem = storage.getItem;
    storage.getItem = (key) => {
      if (key === VoyageArchive.STORAGE_KEY) reads += 1;
      return getItem(key);
    };
    return { storage, archive: new VoyageArchive({ storage }), reads: () => reads };
  }

  it("reads the key once and shares the document", () => {
    const { archive, reads } = countingArchive(JSON.stringify(validPayload()));
    const first = archive.read();
    expect(archive.read()).toBe(first);
    expect(archive.hasDocument()).toBe(true);
    expect(reads()).toBe(1);
  });

  it("re-reads after a write", () => {
    const { archive, reads } = countingArchive();
    expect(archive.read()).toEqual({ status: "missing" });
    expect(archive.write(document())).toBe("ok");
    expect(archive.read().status).toBe("ok");
    expect(reads()).toBe(2);
  });

  it("re-reads after an import", () => {
    const { archive, reads } = countingArchive();
    expect(archive.read()).toEqual({ status: "missing" });
    expect(archive.importDocument(JSON.stringify(validPayload()))).toBe("ok");
    expect(archive.read().status).toBe("ok");
    expect(reads()).toBe(2);
  });

  it("re-reads after clear", () => {
    const { archive, reads } = countingArchive(JSON.stringify(validPayload()));
    expect(archive.read().status).toBe("ok");
    archive.clear();
    expect(archive.read()).toEqual({ status: "missing" });
    expect(reads()).toBe(2);
  });
});
