import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TEST_CONTENT } from "./helpers/content";
import { MAX_PERSISTED_RESOURCE } from "../src/game/resources";
import {
  MAX_CHAPTER_STEPS,
  MAX_JOURNAL_PAGES,
  MAX_REQUEST_ID_CHARS,
  MAX_REQUEST_TAG_CHARS,
} from "../src/game/policy";
import type { SaveState, SerializedVoyage } from "../src/game/types";
import type { ChapterState, JournalPage, RealmRequest } from "../src/game/requests";
import { DIFFICULTY_IDS } from "../src/game/types";
import { createInitialState } from "../src/game/voyage";
import {
  restoreVoyageSave,
  serializeVoyage,
  validateVoyageSave,
  VOYAGE_SAVE_FIELDS,
} from "../src/game/voyageSave";
import type { VoyageSaveContext } from "../src/game/voyageSave";

const KNOWN_NODE_IDS = ["hub", "hunt", "res", "wilds"] as const;
const KNOWN_NODES = new Set<string>(KNOWN_NODE_IDS);
const KNOWN_ACTIONS = new Set<string>(Object.keys(TEST_CONTENT.actions));

function makeContext(overrides: Partial<VoyageSaveContext> = {}): VoyageSaveContext {
  return {
    current: createInitialState(TEST_CONTENT.config),
    config: TEST_CONTENT.config,
    hasNode: (id) => KNOWN_NODES.has(id),
    hasAction: (id) => KNOWN_ACTIONS.has(id),
    ...overrides,
  };
}

// A payload every field codec accepts; rejection cases below violate one field.
function validPayload(): SerializedVoyage {
  return {
    jumpCount: 3,
    sectorBag: ["hunt", "res"],
    mission: {
      id: "supply-run",
      label: "Supply Run",
      steps: ["hunt", "res"],
      index: 1,
      rewardFlux: 8,
      rewardRep: 1,
    },
    completedMissions: ["intro"],
    hull: 12,
    fuel: 7,
    flux: 2,
    rep: 1,
    energy: 3,
    engineTier: 1,
    weaponTier: 0,
    modules: ["Repair Rig"],
    carriages: ["Conductor's Carriage"],
    dimId: "hunt",
    dimName: "Wilds",
    isSurveyed: true,
    seenCutscenes: ["corvus-tutorial:wp1"],
    storyProgress: {
      "fixture-plugin:story": {
        status: "active",
        nodeId: "signal",
        waiting: false,
        trace: [{ nodeId: "signal", choiceId: "left" }],
      },
    },
    pluginState: { fixture: { melts: 2 } },
    difficulty: "hard",
    tutorialInProgress: false,
  };
}

function payloadWith(overrides: Record<string, unknown>): Record<string, unknown> {
  return { ...validPayload(), ...overrides };
}

function asPayload(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

describe("validateVoyageSave", () => {
  it("accepts a canonical payload", () => {
    expect(validateVoyageSave(asPayload(validPayload()))).toBe(true);
  });

  it("accepts a null mission and omitted optional fields", () => {
    const payload = asPayload(validPayload());
    payload["mission"] = null;
    delete payload["completedMissions"];
    delete payload["difficulty"];
    delete payload["storyProgress"];
    delete payload["tutorialInProgress"];
    expect(validateVoyageSave(payload)).toBe(true);
  });

  const missionBase = {
    id: "m1",
    label: "Supply Run",
    steps: ["hunt"],
    index: 0,
    rewardFlux: 1,
    rewardRep: 1,
  };

  const malformed: Array<[string, string, unknown]> = [
    ["jumpCount", "zero", 0],
    ["jumpCount", "above the cap", Number.MAX_SAFE_INTEGER + 1],
    ["jumpCount", "a string", "3"],
    ["jumpCount", "NaN", Number.NaN],
    ["sectorBag", "not an array", "hunt"],
    ["sectorBag", "a non-string entry", ["hunt", 42]],
    ["sectorBag", "an oversized array", Array.from({ length: 1001 }, () => "hunt")],
    [
      "mission",
      "non-array steps",
      { id: "m1", label: "Supply Run", steps: "hunt", index: 0, rewardFlux: 1, rewardRep: 1 },
    ],
    [
      "mission",
      "a negative index",
      { id: "m1", label: "Supply Run", steps: ["hunt"], index: -1, rewardFlux: 1, rewardRep: 1 },
    ],
    [
      "mission",
      "negative rewards",
      { id: "m1", label: "Supply Run", steps: ["hunt"], index: 0, rewardFlux: -1, rewardRep: 1 },
    ],
    [
      "mission",
      "an oversized id",
      {
        id: "x".repeat(101),
        label: "Supply Run",
        steps: ["hunt"],
        index: 0,
        rewardFlux: 1,
        rewardRep: 1,
      },
    ],
    [
      "mission",
      "an oversized label",
      {
        id: "m1",
        label: "x".repeat(201),
        steps: ["hunt"],
        index: 0,
        rewardFlux: 1,
        rewardRep: 1,
      },
    ],
    [
      "mission",
      "too many steps",
      {
        id: "m1",
        label: "Supply Run",
        steps: Array.from({ length: 101 }, () => "hunt"),
        index: 0,
        rewardFlux: 1,
        rewardRep: 1,
      },
    ],
    ["completedMissions", "a non-string entry", ["m1", 7]],
    ["completedMissions", "not an array", "m1"],
    ["hull", "negative", -1],
    ["hull", "above the cap", 10_001],
    ["hull", "a string", "12"],
    ["fuel", "negative", -1],
    ["fuel", "above the cap", Number.MAX_SAFE_INTEGER + 1],
    ["flux", "negative", -1],
    ["rep", "infinite", Number.POSITIVE_INFINITY],
    ["energy", "above the cap", 10_001],
    ["engineTier", "above the cap", 101],
    ["weaponTier", "above the cap", 101],
    ["seenCutscenes", "not an array", "wp1"],
    ["seenCutscenes", "a non-string entry", [7]],
    ["modules", "missing", undefined],
    ["modules", "not an array", "Astrolabe"],
    ["modules", "a non-string entry", ["Astrolabe", 7]],
    ["carriages", "missing", undefined],
    ["carriages", "not an array", "Greenhouse"],
    ["carriages", "a non-string entry", ["Greenhouse", {}]],
    [
      "storyProgress",
      "an unknown status",
      { "p:story": { status: "paused", nodeId: "signal", waiting: false, trace: [] } },
    ],
    ["difficulty", "an unknown id", "nightmare"],
    ["pluginState", "an array", ["x"]],
    ["mission", "a non-string id", { ...missionBase, id: 5 }],
    ["mission", "a primitive", 5],
    ["mission", "a non-string label", { ...missionBase, label: {} }],
    ["mission", "a non-string step", { ...missionBase, steps: ["hunt", 7] }],
    ["mission", "a NaN index", { ...missionBase, index: Number.NaN }],
    ["mission", "a non-string rewardRep", { ...missionBase, rewardRep: "1" }],
    ["mission", "a NaN rewardRep", { ...missionBase, rewardRep: Number.NaN }],
    ["mission", "a negative rewardRep", { ...missionBase, rewardRep: -1 }],
    ["storyProgress", "a null entry", { "p:story": null }],
    [
      "storyProgress",
      "a non-string nodeId",
      { "p:story": { status: "active", nodeId: 5, waiting: false, trace: [] } },
    ],
    [
      "storyProgress",
      "a non-boolean waiting",
      { "p:story": { status: "active", nodeId: "signal", waiting: "no", trace: [] } },
    ],
    [
      "storyProgress",
      "a non-array trace",
      { "p:story": { status: "active", nodeId: "signal", waiting: false, trace: "x" } },
    ],
    [
      "storyProgress",
      "a non-record trace entry",
      { "p:story": { status: "active", nodeId: "signal", waiting: false, trace: [null] } },
    ],
    [
      "storyProgress",
      "a non-string trace nodeId",
      {
        "p:story": {
          status: "active",
          nodeId: "signal",
          waiting: false,
          trace: [{ nodeId: 1, choiceId: "c" }],
        },
      },
    ],
    [
      "storyProgress",
      "a non-string trace choiceId",
      {
        "p:story": {
          status: "active",
          nodeId: "signal",
          waiting: false,
          trace: [{ nodeId: "n", choiceId: 1 }],
        },
      },
    ],
    [
      "storyProgress",
      "an oversized trace nodeId",
      {
        "p:story": {
          status: "active",
          nodeId: "signal",
          waiting: false,
          trace: [{ nodeId: "n".repeat(33), choiceId: "c" }],
        },
      },
    ],
    [
      "storyProgress",
      "an oversized trace choiceId",
      {
        "p:story": {
          status: "active",
          nodeId: "signal",
          waiting: false,
          trace: [{ nodeId: "n", choiceId: "c".repeat(33) }],
        },
      },
    ],
    [
      "storyProgress",
      "an oversized nodeId",
      {
        "p:story": {
          status: "active",
          nodeId: "n".repeat(33),
          waiting: false,
          trace: [],
        },
      },
    ],
    [
      "storyProgress",
      "a non-string trace nodeId with a length",
      {
        "p:story": {
          status: "active",
          nodeId: "signal",
          waiting: false,
          trace: [{ nodeId: [], choiceId: "c" }],
        },
      },
    ],
    [
      "storyProgress",
      "a non-string trace choiceId with a length",
      {
        "p:story": {
          status: "active",
          nodeId: "signal",
          waiting: false,
          trace: [{ nodeId: "n", choiceId: [] }],
        },
      },
    ],
    [
      "storyProgress",
      "an oversized storyline key",
      {
        ["k".repeat(101)]: {
          status: "active",
          nodeId: "signal",
          waiting: false,
          trace: [],
        },
      },
    ],
    [
      "storyProgress",
      "a trace longer than the cap",
      {
        "p:story": {
          status: "active",
          nodeId: "signal",
          waiting: false,
          trace: Array.from({ length: 17 }, (_, i) => ({ nodeId: `n${i}`, choiceId: "c" })),
        },
      },
    ],
  ];

  it.each(malformed)("rejects %s when it is %s", (field, _why, value) => {
    expect(validateVoyageSave(payloadWith({ [field]: value }))).toBe(false);
  });

  it("accepts mission fields and string arrays at their exact caps", () => {
    const mission = {
      id: "x".repeat(100),
      label: "y".repeat(200),
      steps: Array.from({ length: 100 }, (_, i) => `n${i}`),
      index: 0,
      rewardFlux: 0,
      rewardRep: 0,
    };
    expect(validateVoyageSave(payloadWith({ mission }))).toBe(true);
    expect(
      validateVoyageSave(payloadWith({ sectorBag: Array.from({ length: 1000 }, () => "hunt") })),
    ).toBe(true);
  });

  it("accepts story progress at its exact per-field caps", () => {
    const nodeId = "n".repeat(32);
    const progress = {
      status: "active",
      nodeId,
      waiting: true,
      trace: Array.from({ length: 16 }, () => ({ nodeId, choiceId: "c".repeat(32) })),
    };
    const storyProgress = { ["k".repeat(100)]: progress };
    expect(validateVoyageSave(payloadWith({ storyProgress }))).toBe(true);
  });

  it("accepts exactly 32 storylines", () => {
    const storyProgress = Object.fromEntries(
      Array.from({ length: 32 }, (_, i) => [
        `p${i}`,
        { status: "active", nodeId: "signal", waiting: false, trace: [] },
      ]),
    );
    expect(validateVoyageSave(payloadWith({ storyProgress }))).toBe(true);
  });

  it("accepts pluginState with exactly 200 keys", () => {
    const pluginState = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`key-${i}`, i]));
    expect(validateVoyageSave(payloadWith({ pluginState }))).toBe(true);
  });

  it("accepts pluginState whose JSON is exactly 64KB", () => {
    const pluginState = { big: "x".repeat(64 * 1024 - 10) };
    expect(JSON.stringify(pluginState)).toHaveLength(64 * 1024);
    expect(validateVoyageSave(payloadWith({ pluginState }))).toBe(true);
  });

  it("accepts story progress whose JSON is exactly 64KB", () => {
    // Control characters expand six-fold in JSON, so this valid shape lands on
    // the byte ceiling exactly: the ceiling is inclusive.
    const nodeId = "\u0001".repeat(32);
    const choiceId = "\u0001".repeat(24);
    const progress = {
      status: "active",
      nodeId,
      waiting: false,
      trace: Array.from({ length: 13 }, () => ({ nodeId, choiceId })),
    };
    const keyLengths = [100, 100, 100, 100, 100, 100, 100, 15, 3, 3, 3, 3, 3];
    const storyProgress = Object.fromEntries(
      keyLengths.map((length, i) => [
        `k${String(i).padStart(2, "0")}${"x".repeat(length - 3)}`,
        progress,
      ]),
    );
    expect(JSON.stringify(storyProgress)).toHaveLength(64 * 1024);
    expect(validateVoyageSave(payloadWith({ storyProgress }))).toBe(true);
  });

  it("rejects storyProgress with more than 32 entries", () => {
    const storyProgress = Object.fromEntries(
      Array.from({ length: 33 }, (_, i) => [
        `plugin-${i}`,
        { status: "active", nodeId: "signal", waiting: false, trace: [] },
      ]),
    );
    expect(validateVoyageSave(payloadWith({ storyProgress }))).toBe(false);
  });

  it("rejects storyProgress whose JSON exceeds 64KB", () => {
    // Control characters are shape-legal but expand six-fold in JSON, so the
    // byte ceiling is reachable without violating any per-field length bound.
    const nodeId = "\u0001".repeat(32);
    const entry = { nodeId, choiceId: nodeId };
    const progress = {
      status: "active",
      nodeId,
      waiting: false,
      trace: Array.from({ length: 16 }, () => entry),
    };
    const storyProgress = Object.fromEntries(
      Array.from({ length: 32 }, (_, i) => [
        "\u0001".repeat(98) + String(i).padStart(2, "0"),
        progress,
      ]),
    );
    expect(validateVoyageSave(payloadWith({ storyProgress }))).toBe(false);
  });

  it("rejects pluginState with more than 200 keys", () => {
    const pluginState = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`key-${i}`, i]));
    expect(validateVoyageSave(payloadWith({ pluginState }))).toBe(false);
  });

  it("rejects pluginState whose JSON exceeds 64KB", () => {
    expect(validateVoyageSave(payloadWith({ pluginState: { big: "x".repeat(64 * 1024) } }))).toBe(
      false,
    );
  });
});

describe("restoreVoyageSave idempotence", () => {
  const arbitraryPayloads: Array<[string, unknown]> = [
    ["an empty object", {}],
    ["the canonical payload", validPayload()],
    [
      "wrong scalar types",
      payloadWith({
        jumpCount: "12",
        hull: null,
        fuel: "7",
        rep: [],
        energy: Number.NaN,
        engineTier: Number.POSITIVE_INFINITY,
      }),
    ],
    [
      "out-of-range numbers",
      payloadWith({
        jumpCount: 0,
        hull: -1,
        fuel: 1_000_001,
        flux: -3,
        rep: Number.NEGATIVE_INFINITY,
        energy: 10_001,
        engineTier: 101,
        weaponTier: -1,
      }),
    ],
    ["huge strings", payloadWith({ modules: "x".repeat(100_000), jumpCount: "9".repeat(100_000) })],
    [
      "unicode",
      payloadWith({
        dimId: "🚂🌌",
        dimName: "軌道",
        modules: ["修復"],
        carriages: ["Conductor's Carriage"],
      }),
    ],
    [
      "arrays where objects belong",
      payloadWith({ mission: [], storyProgress: [], pluginState: [] }),
    ],
    [
      "null collections",
      payloadWith({
        mission: null,
        completedMissions: null,
        storyProgress: null,
        pluginState: null,
        seenCutscenes: null,
        sectorBag: null,
      }),
    ],
    [
      "an unresolvable mission route",
      payloadWith({
        mission: {
          id: "m1",
          label: "Supply Run",
          steps: ["hunt", "missing"],
          index: 99,
          rewardFlux: -4,
          rewardRep: Number.NaN,
        },
      }),
    ],
    [
      "a mission with coercible fields",
      payloadWith({
        mission: { id: 7, label: {}, steps: ["hunt"], index: 0.5, rewardFlux: "8", rewardRep: -1 },
      }),
    ],
    [
      "__proto__ keys",
      JSON.parse(
        '{"__proto__": {"polluted": true}, "pluginState": {"__proto__": {"polluted": true}}, "storyProgress": {"__proto__": {"polluted": true}}}',
      ),
    ],
  ];

  it.each(arbitraryPayloads)("restore(restore(x)) equals restore(x) for %s", (_label, raw) => {
    const ctx = makeContext();
    const once = restoreVoyageSave(raw as SerializedVoyage, ctx);
    const twice = restoreVoyageSave(once, ctx);
    expect(twice).toEqual(once);
  });

  it("restore(restore(x)) equals restore(x) for arbitrary JSON", () => {
    const ctx = makeContext();
    fc.assert(
      fc.property(fc.jsonValue({ maxDepth: 4 }), (raw) => {
        const once = restoreVoyageSave(raw as unknown as SerializedVoyage, ctx);
        expect(restoreVoyageSave(once, ctx)).toEqual(once);
      }),
      { numRuns: 150 },
    );
  });
});

describe("restoreVoyageSave fallbacks", () => {
  it("keeps live values when a saved scalar is unusable", () => {
    const current = {
      ...createInitialState(TEST_CONTENT.config),
      jumpCount: 5,
      hull: 10,
      energy: 4,
      modules: [],
      carriages: [],
      dimId: "hub" as const,
      dimName: "Scrapyard Outpost",
    };
    const restored = restoreVoyageSave(
      {
        jumpCount: Number.NaN,
        hull: Number.POSITIVE_INFINITY,
        energy: Number.NaN,
        modules: 42,
        carriages: 42,
        dimId: 42,
        dimName: 42,
      } as unknown as SerializedVoyage,
      makeContext({ current }),
    );
    expect(restored.jumpCount).toBe(5);
    expect(restored.hull).toBe(10);
    expect(restored.energy).toBe(4);
    expect(restored.modules).toEqual([]);
    expect(restored.carriages).toEqual([]);
    expect(restored.dimId).toBe("hub");
    expect(restored.dimName).toBe("Scrapyard Outpost");
  });

  it("restores omitted gear arrays to empty defaults while validation rejects them", () => {
    const missing = asPayload(validPayload());
    delete missing["modules"];
    delete missing["carriages"];
    expect(validateVoyageSave(missing)).toBe(false);
    const restored = restoreVoyageSave({} as SerializedVoyage, makeContext());
    expect(restored.modules).toEqual([]);
    expect(restored.carriages).toEqual([]);
  });

  it("keeps live ids when a saved id is empty", () => {
    const current = {
      ...createInitialState(TEST_CONTENT.config),
      dimId: "hub" as const,
      dimName: "Scrapyard Outpost",
    };
    const restored = restoreVoyageSave(
      { dimId: "", dimName: "" } as SerializedVoyage,
      makeContext({ current }),
    );
    expect(restored.dimId).toBe("hub");
    expect(restored.dimName).toBe("Scrapyard Outpost");
  });

  it("keeps saved strings when they are present", () => {
    const restored = restoreVoyageSave(
      {
        modules: ["M", "N"],
        carriages: ["C", "D"],
        dimId: "hunt",
        dimName: "Wilds",
      } as SerializedVoyage,
      makeContext(),
    );
    expect(restored.modules).toEqual(["M", "N"]);
    expect(restored.carriages).toEqual(["C", "D"]);
    expect(restored.dimId).toBe("hunt");
    expect(restored.dimName).toBe("Wilds");
  });

  it("drops non-string gear entries", () => {
    const restored = restoreVoyageSave(
      {
        modules: ["Astrolabe", 7, null],
        carriages: ["Conductor's Carriage", {}],
      } as unknown as SerializedVoyage,
      makeContext(),
    );
    expect(restored.modules).toEqual(["Astrolabe"]);
    expect(restored.carriages).toEqual(["Conductor's Carriage"]);
  });

  it("keeps the live collections when saved collections are missing", () => {
    const current = {
      ...createInitialState(TEST_CONTENT.config),
      completedMissions: ["done"],
      seenCutscenes: ["kept"],
    };
    const restored = restoreVoyageSave({} as SerializedVoyage, makeContext({ current }));
    expect(restored.completedMissions).toEqual(["done"]);
    expect(restored.seenCutscenes).toEqual(["kept"]);
  });

  it("drops non-string entries from saved collections", () => {
    const restored = restoreVoyageSave(
      {
        completedMissions: ["m1", 7],
        seenCutscenes: ["wp1", 7],
        sectorBag: ["hunt", 42],
      } as unknown as SerializedVoyage,
      makeContext({ hasNode: () => true }),
    );
    expect(restored.completedMissions).toEqual(["m1"]);
    expect(restored.seenCutscenes).toEqual(["wp1"]);
    expect(restored.sectorBag).toEqual(["hunt"]);
  });

  it("drops a mission route with no steps", () => {
    const mission = { id: "m", label: "L", steps: [], index: 0, rewardFlux: 0, rewardRep: 0 };
    expect(
      restoreVoyageSave({ mission } as unknown as SerializedVoyage, makeContext()).mission,
    ).toBeNull();
  });

  it("drops a malformed mission route instead of inventing steps", () => {
    const ctx = makeContext({ hasNode: () => true });
    const nonArray = { id: "m", label: "L", steps: "hunt", index: 0, rewardFlux: 0, rewardRep: 0 };
    const nonStringStep = { ...nonArray, steps: ["hunt", 42] };
    expect(
      restoreVoyageSave({ mission: nonArray } as unknown as SerializedVoyage, ctx).mission,
    ).toBeNull();
    expect(
      restoreVoyageSave({ mission: nonStringStep } as unknown as SerializedVoyage, ctx).mission,
    ).toBeNull();
  });
});

describe("serializeVoyage / restoreVoyageSave round-trip", () => {
  it("round-trips a canonical SaveState with resolvable mission and sector ids", () => {
    const state: SaveState = {
      ...createInitialState(TEST_CONTENT.config),
      jumpCount: 4,
      hull: 12,
      fuel: 7,
      flux: 3,
      rep: 2,
      energy: 1,
      engineTier: 1,
      weaponTier: 0,
      modules: ["Exoplating", "Astrolabe"],
      carriages: ["Conductor's Carriage", "Greenhouse"],
      dimId: "hunt",
      dimName: "Wilds",
      isSurveyed: true,
      seenCutscenes: ["corvus-tutorial:wp1"],
      storyProgress: {
        "fixture-plugin:story": {
          status: "complete",
          nodeId: "signal",
          waiting: false,
          trace: [{ nodeId: "signal", choiceId: "left" }],
        },
      },
      pluginState: { fixture: { melts: 2 } },
      difficulty: "hard",
      tutorialInProgress: true,
      completedMissions: ["intro"],
      mission: {
        id: "supply-run",
        label: "Supply Run",
        steps: ["hunt", "res"],
        index: 1,
        rewardFlux: 8,
        rewardRep: 1,
      },
    };

    const serialized = serializeVoyage(state, { sectorBag: ["hunt", "res"] });
    expect(restoreVoyageSave(serialized, makeContext())).toEqual(serialized);
  });

  // In-domain means every field already satisfies its persisted shape: bounded
  // resources, a route validate accepts, short string collections, and a
  // story/plugin bag small enough to stay under the JSON byte ceilings.
  const shortString = fc.string({ maxLength: 8 });
  const missionArb = fc
    .tuple(
      fc.string({ maxLength: 10 }),
      fc.string({ maxLength: 10 }),
      fc.array(fc.constantFrom(...KNOWN_NODE_IDS), { maxLength: 4 }),
      fc.nat({ max: 100 }),
      fc.integer({ min: 0, max: 1_000_000 }),
      fc.integer({ min: 0, max: 1_000_000 }),
    )
    .map(([id, label, steps, index, rewardFlux, rewardRep]) => ({
      id,
      label,
      steps,
      index,
      rewardFlux,
      rewardRep,
    }));
  const storyProgressArb = fc.dictionary(
    fc.string({ maxLength: 10 }),
    fc.record({
      status: fc.constantFrom("active", "complete"),
      nodeId: fc.string({ maxLength: 10 }),
      waiting: fc.boolean(),
      trace: fc.array(
        fc.record({ nodeId: fc.string({ maxLength: 10 }), choiceId: fc.string({ maxLength: 10 }) }),
        { maxLength: 3 },
      ),
    }),
    { maxKeys: 4 },
  );
  const saveStateArb: fc.Arbitrary<SaveState> = fc
    .record({
      jumpCount: fc.integer({ min: 1, max: MAX_PERSISTED_RESOURCE }),
      sectorBag: fc.array(shortString, { maxLength: 4 }),
      mission: fc.option(missionArb, { nil: null }),
      completedMissions: fc.array(shortString, { maxLength: 4 }),
      hull: fc.integer({ min: 0, max: TEST_CONTENT.config.MAX_HULL }),
      fuel: fc.integer({ min: 0, max: MAX_PERSISTED_RESOURCE }),
      flux: fc.integer({ min: 0, max: MAX_PERSISTED_RESOURCE }),
      rep: fc.integer({ min: 0, max: MAX_PERSISTED_RESOURCE }),
      energy: fc.integer({
        min: 0,
        max: TEST_CONTENT.config.START_ENERGY + TEST_CONTENT.config.MAX_TIER,
      }),
      engineTier: fc.integer({ min: 0, max: TEST_CONTENT.config.MAX_TIER }),
      weaponTier: fc.integer({ min: 0, max: TEST_CONTENT.config.MAX_TIER }),
      modules: fc.array(shortString, { maxLength: 4 }),
      carriages: fc.array(shortString, { maxLength: 4 }),
      dimId: shortString,
      dimName: shortString,
      isSurveyed: fc.boolean(),
      seenCutscenes: fc.array(shortString, { maxLength: 4 }),
      storyProgress: storyProgressArb,
      pluginState: fc.dictionary(shortString, fc.jsonValue({ maxDepth: 2 }), { maxKeys: 4 }),
      difficulty: fc.constantFrom(...DIFFICULTY_IDS),
      tutorialInProgress: fc.boolean(),
    })
    .map((overrides) => ({ ...createInitialState(TEST_CONTENT.config), ...overrides }));

  it("serializes any in-domain SaveState into a payload validate accepts", () => {
    fc.assert(
      fc.property(saveStateArb, (state) => {
        const serialized = serializeVoyage(state, { sectorBag: state.sectorBag });
        expect(validateVoyageSave(serialized as unknown as Record<string, unknown>)).toBe(true);
      }),
      { numRuns: 150 },
    );
  });
});

describe("serializeVoyage picks", () => {
  it("persists the live collections, plugin state and tutorial marker", () => {
    const state: SaveState = {
      ...createInitialState(TEST_CONTENT.config),
      completedMissions: ["intro"],
      seenCutscenes: ["wp1"],
      pluginState: { fixture: { melts: 2 } },
      tutorialInProgress: false,
    };
    const out = serializeVoyage(state, { sectorBag: [] });
    expect(out.completedMissions).toEqual(["intro"]);
    expect(out.seenCutscenes).toEqual(["wp1"]);
    expect(out.pluginState).toEqual({ fixture: { melts: 2 } });
    expect(out.tutorialInProgress).toBe(false);
  });

  it("falls back for absent optional collections and difficulty", () => {
    const state = {
      ...createInitialState(TEST_CONTENT.config),
      seenCutscenes: undefined,
      difficulty: undefined,
    } as unknown as SaveState;
    const out = serializeVoyage(state, { sectorBag: [] });
    expect(out.seenCutscenes).toEqual([]);
    expect(out.difficulty).toBe("normal");
  });
});

describe("restoreVoyageSave hostile inputs", () => {
  const hostileValues: Array<[string, unknown]> = [
    ["null", null],
    ["an array", ["x", 1, null]],
    ["a huge string", "x".repeat(100_000)],
    ["__proto__ keys", JSON.parse('{"__proto__": {"polluted": true}}')],
    ["NaN", Number.NaN],
    ["a negative number", -9_999],
    ["unicode", "🚂軌道\u0000"],
    ["a nested record", { a: { b: [1, 2, 3] } }],
  ];

  it("never throws for any field", () => {
    const ctx = makeContext();
    const fields = Object.keys(VOYAGE_SAVE_FIELDS);
    for (const field of fields) {
      for (const [_label, value] of hostileValues) {
        const raw = { [field]: value } as unknown as SerializedVoyage;
        expect(() => restoreVoyageSave(raw, ctx), `${field} = ${_label}`).not.toThrow();
        expect(Object.keys(restoreVoyageSave(raw, ctx))).toHaveLength(fields.length);
      }
    }
  });

  it("never throws for hostile payload containers", () => {
    const ctx = makeContext();
    const containers: unknown[] = [
      [],
      "payload",
      42,
      true,
      JSON.parse('{"__proto__": {"polluted": true}}'),
    ];
    for (const raw of containers) {
      expect(() => restoreVoyageSave(raw as SerializedVoyage, ctx)).not.toThrow();
    }
  });
});

describe("voyage save Realm Request and Chapter codecs", () => {
  const validRequest: RealmRequest = {
    nodeId: "res",
    problemTag: "supply",
    constraintTag: "iron",
    trait: "iron",
    targetActionId: "res_drill",
    direct: false,
    status: "open",
    step: 2,
    actorKey: "kora",
    targetKey: null,
    templateKey: "fixture:tpl",
  };
  const validChapter: ChapterState = {
    problemTag: "supply",
    step: 2,
    resolved: 1,
    lastActorKey: "kora",
    lastTargetKey: null,
  };

  it("accepts valid request and chapter and restores them", () => {
    expect(
      validateVoyageSave(payloadWith({ realmRequest: validRequest, chapter: validChapter })),
    ).toBe(true);
    const restored = restoreVoyageSave(
      { realmRequest: validRequest, chapter: validChapter } as SerializedVoyage,
      makeContext(),
    );
    expect(restored.realmRequest).toEqual(validRequest);
    expect(restored.chapter).toEqual(validChapter);
  });

  it("keeps long namespaced plugin ids while free-text tags stay capped at 64", () => {
    const nodeId = `${"p".repeat(64)}:${"n".repeat(64)}`;
    const actionId = `${"p".repeat(64)}:${"a".repeat(64)}`;
    expect(nodeId.length).toBeGreaterThan(MAX_REQUEST_TAG_CHARS);
    expect(actionId.length).toBeGreaterThan(MAX_REQUEST_TAG_CHARS);
    const request: RealmRequest = {
      ...validRequest,
      nodeId,
      targetActionId: actionId,
      trait: "Long Salvage",
      constraintTag: "Long Salvage",
    };
    expect(validateVoyageSave(payloadWith({ realmRequest: request }))).toBe(true);
    const ctx = makeContext({
      hasNode: (id) => id === nodeId,
      hasAction: (id) => id === actionId,
    });
    const restored = restoreVoyageSave({ realmRequest: request } as SerializedVoyage, ctx);
    expect(restored.realmRequest).toEqual(request);
    // Free-text tags still obey the 64-char limit.
    for (const field of ["problemTag", "constraintTag", "trait"] as const) {
      const over = { ...request, [field]: "x".repeat(MAX_REQUEST_TAG_CHARS + 1) };
      expect(validateVoyageSave(payloadWith({ realmRequest: over }))).toBe(false);
    }
    const longNode = {
      ...request,
      nodeId: `${"p".repeat(64)}:${"n".repeat(MAX_REQUEST_ID_CHARS)}`,
    };
    expect(validateVoyageSave(payloadWith({ realmRequest: longNode }))).toBe(false);
  });

  it("restores missing or explicit null fields to null", () => {
    const missing = restoreVoyageSave({} as SerializedVoyage, makeContext());
    expect(missing.realmRequest).toBeNull();
    expect(missing.chapter).toBeNull();
    const explicit = restoreVoyageSave(
      { realmRequest: null, chapter: null } as SerializedVoyage,
      makeContext(),
    );
    expect(explicit.realmRequest).toBeNull();
    expect(explicit.chapter).toBeNull();
  });

  it("restores malformed fields to null even when live state has valid ones", () => {
    const current = {
      ...createInitialState(TEST_CONTENT.config),
      dimId: "res",
      realmRequest: validRequest,
      chapter: validChapter,
    };
    const ctx = makeContext({ current });
    const malformed = restoreVoyageSave(
      {
        realmRequest: { ...validRequest, trait: "x".repeat(200) },
        chapter: { ...validChapter, step: -1 },
      } as unknown as SerializedVoyage,
      ctx,
    );
    expect(malformed.realmRequest).toBeNull();
    expect(malformed.chapter).toBeNull();
  });

  it("rejects malformed request shapes", () => {
    const badRequests: unknown[] = [
      [],
      "request",
      { ...validRequest, nodeId: "" },
      { ...validRequest, nodeId: "x".repeat(MAX_REQUEST_ID_CHARS + 1) },
      { ...validRequest, nodeId: "missing" },
      { ...validRequest, nodeId: "__proto__" },
      { ...validRequest, nodeId: "constructor" },
      { ...validRequest, nodeId: "toString" },
      { ...validRequest, problemTag: 7 },
      { ...validRequest, constraintTag: undefined },
      { ...validRequest, trait: null },
      { ...validRequest, trait: "surface" },
      { ...validRequest, trait: "toString" },
      { ...validRequest, targetActionId: "" },
      { ...validRequest, targetActionId: "toString", trait: "toString" },
      { ...validRequest, targetActionId: "__proto__", trait: "__proto__" },
      { ...validRequest, direct: "yes" },
      { ...validRequest, status: "done" },
      { ...validRequest, step: -1 },
      { ...validRequest, step: MAX_CHAPTER_STEPS + 1 },
      { ...validRequest, step: "2" },
      { ...validRequest, actorKey: 5 },
      { ...validRequest, targetKey: "x".repeat(MAX_REQUEST_TAG_CHARS + 1) },
      { ...validRequest, templateKey: 1 },
    ];
    for (const realmRequest of badRequests) {
      expect(validateVoyageSave(payloadWith({ realmRequest })), JSON.stringify(realmRequest)).toBe(
        false,
      );
      const restored = restoreVoyageSave({ realmRequest } as SerializedVoyage, makeContext());
      expect(restored.realmRequest).toBeNull();
    }
  });

  it("rejects malformed chapter shapes", () => {
    const badChapters: unknown[] = [
      [],
      "chapter",
      { ...validChapter, problemTag: null },
      { ...validChapter, problemTag: "x".repeat(MAX_REQUEST_TAG_CHARS + 1) },
      { ...validChapter, step: Number.NaN },
      { ...validChapter, step: MAX_CHAPTER_STEPS + 1 },
      { ...validChapter, resolved: -1 },
      { ...validChapter, resolved: 3 },
      { ...validChapter, step: 0, resolved: 1 },
      { ...validChapter, resolved: "1" },
      { ...validChapter, lastActorKey: 1 },
      { ...validChapter, lastTargetKey: "x".repeat(MAX_REQUEST_TAG_CHARS + 1) },
    ];
    for (const chapter of badChapters) {
      expect(validateVoyageSave(payloadWith({ chapter })), JSON.stringify(chapter)).toBe(false);
      const restored = restoreVoyageSave({ chapter } as SerializedVoyage, makeContext());
      expect(restored.chapter).toBeNull();
    }
  });

  it("checks registry bounds for well-shaped plugin requests on restore", () => {
    const unknownNode = { ...validRequest, nodeId: "other:sector" };
    const unknownAction = {
      ...validRequest,
      targetActionId: "other:strike",
      trait: "other:strike",
    };
    const labeledPluginAction = {
      ...validRequest,
      targetActionId: "other:strike",
      trait: "Salvage Melt",
    };
    for (const realmRequest of [unknownNode, unknownAction, labeledPluginAction]) {
      expect(validateVoyageSave(payloadWith({ realmRequest }))).toBe(true);
      expect(
        restoreVoyageSave({ realmRequest } as SerializedVoyage, makeContext()).realmRequest,
      ).toBeNull();
    }
    const ctx = makeContext({
      hasNode: (id) => id === "other:sector" || KNOWN_NODES.has(id),
      hasAction: (id) => id === "other:strike" || KNOWN_ACTIONS.has(id),
    });
    expect(
      restoreVoyageSave({ realmRequest: unknownNode } as SerializedVoyage, ctx).realmRequest,
    ).toEqual(unknownNode);
    expect(
      restoreVoyageSave({ realmRequest: unknownAction } as SerializedVoyage, ctx).realmRequest,
    ).toEqual(unknownAction);
    expect(
      restoreVoyageSave({ realmRequest: labeledPluginAction } as SerializedVoyage, ctx)
        .realmRequest,
    ).toEqual(labeledPluginAction);
  });

  it("structuredClones request and chapter on pick so serialization never aliases live state", () => {
    const state = {
      ...createInitialState(TEST_CONTENT.config),
      realmRequest: structuredClone(validRequest),
      chapter: structuredClone(validChapter),
    };
    const out = serializeVoyage(state, { sectorBag: [] });
    expect(out.realmRequest).toEqual(validRequest);
    expect(out.chapter).toEqual(validChapter);
    if (state.realmRequest) state.realmRequest.status = "resolved";
    if (state.chapter) state.chapter.step = 99;
    expect(out.realmRequest?.status).toBe("open");
    expect(out.chapter?.step).toBe(2);
  });

  it("floors fractional restored counters and keeps valid bounded values idempotent", () => {
    const restored = restoreVoyageSave(
      {
        realmRequest: { ...validRequest, step: 1.9 },
        chapter: { ...validChapter, step: 2.9, resolved: 1.2 },
      } as SerializedVoyage,
      makeContext(),
    );
    expect(restored.realmRequest?.step).toBe(1);
    expect(restored.chapter?.step).toBe(2);
    expect(restored.chapter?.resolved).toBe(1);
    expect(restoreVoyageSave(restored, makeContext())).toEqual(restored);
  });
});

describe("voyage save Journal codec", () => {
  const page = (overrides: Partial<JournalPage> = {}): JournalPage => ({
    chapter: 1,
    waypoint: 5,
    realm: "Scrapyard Outpost",
    difficulty: "normal",
    problemTag: "beasts",
    stepsTotal: 3,
    stepsResolved: 1,
    lastTrait: "iron",
    resolved: false,
    ...overrides,
  });

  it("round-trips valid pages and never aliases live pages", () => {
    const pages = [
      page({ chapter: 1 }),
      page({
        chapter: 2,
        waypoint: 9,
        realm: "Supply Site",
        difficulty: "hard",
        problemTag: "supply",
        stepsTotal: 2,
        stepsResolved: 2,
        lastTrait: null,
        resolved: true,
      }),
    ];
    expect(validateVoyageSave(payloadWith({ journal: pages }))).toBe(true);
    const state = { ...createInitialState(TEST_CONTENT.config), journal: structuredClone(pages) };
    const out = serializeVoyage(state, { sectorBag: [] });
    expect(out.journal).toEqual(pages);
    if (state.journal[0]) state.journal[0].chapter = 99;
    expect(out.journal?.[0]?.chapter).toBe(1);
    if (out.journal?.[0]) out.journal[0].chapter = 77;
    expect(state.journal[0]?.chapter).toBe(99);
    const restored = restoreVoyageSave({ journal: pages } as SerializedVoyage, makeContext());
    expect(restored.journal).toEqual(pages);
    expect(restoreVoyageSave(restored, makeContext())).toEqual(restored);
  });

  it("defaults old archives without a journal to []", () => {
    const current = { ...createInitialState(TEST_CONTENT.config), journal: [page()] };
    const missing = restoreVoyageSave({} as SerializedVoyage, makeContext({ current }));
    expect(missing.journal).toEqual([]);
    const explicit = restoreVoyageSave(
      { journal: undefined } as unknown as SerializedVoyage,
      makeContext({ current }),
    );
    expect(explicit.journal).toEqual([]);
    expect(validateVoyageSave(payloadWith({}))).toBe(true);
    expect(
      serializeVoyage(createInitialState(TEST_CONTENT.config), { sectorBag: [] }).journal,
    ).toEqual([]);
  });

  it("drops malformed entries without throwing and rejects malformed arrays", () => {
    const good = page();
    const later = page({ chapter: 2 });
    const badEntries: unknown[] = [
      null,
      "page",
      {},
      { ...good, chapter: -1 },
      { ...good, chapter: 1.5 },
      { ...good, chapter: "1" },
      { ...good, waypoint: -2 },
      { ...good, waypoint: 2.5 },
      { ...good, realm: 7 },
      { ...good, realm: "x".repeat(MAX_REQUEST_TAG_CHARS + 1) },
      { ...good, difficulty: "impossible" },
      { ...good, problemTag: null },
      { ...good, problemTag: "x".repeat(MAX_REQUEST_TAG_CHARS + 1) },
      { ...good, stepsTotal: -1 },
      { ...good, stepsTotal: MAX_CHAPTER_STEPS + 1 },
      { ...good, stepsTotal: 2, stepsResolved: 3 },
      { ...good, stepsResolved: 1.2 },
      { ...good, lastTrait: 4 },
      { ...good, lastTrait: "x".repeat(MAX_REQUEST_TAG_CHARS + 1) },
      { ...good, resolved: "no" },
    ];
    for (const bad of badEntries) {
      expect(validateVoyageSave(payloadWith({ journal: [bad] })), JSON.stringify(bad)).toBe(false);
      const restored = restoreVoyageSave(
        { journal: [good, bad, later] } as unknown as SerializedVoyage,
        makeContext(),
      );
      expect(restored.journal, JSON.stringify(bad)).toEqual([good, later]);
    }
    expect(validateVoyageSave(payloadWith({ journal: "not-an-array" }))).toBe(false);
    expect(
      restoreVoyageSave({ journal: "not-an-array" } as unknown as SerializedVoyage, makeContext())
        .journal,
    ).toEqual([]);
  });

  it("keeps the most recent pages when a journal exceeds the cap", () => {
    const many = Array.from({ length: MAX_JOURNAL_PAGES + 5 }, (_, i) =>
      page({ chapter: i + 1, waypoint: i + 1 }),
    );
    expect(validateVoyageSave(payloadWith({ journal: many }))).toBe(false);
    expect(validateVoyageSave(payloadWith({ journal: many.slice(0, MAX_JOURNAL_PAGES) }))).toBe(
      true,
    );
    const restored = restoreVoyageSave(
      { journal: many } as unknown as SerializedVoyage,
      makeContext(),
    );
    expect(restored.journal).toHaveLength(MAX_JOURNAL_PAGES);
    expect(restored.journal?.[0]?.chapter).toBe(6);
    expect(restored.journal?.[MAX_JOURNAL_PAGES - 1]?.chapter).toBe(MAX_JOURNAL_PAGES + 5);
  });
});
