import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GAME_DATA } from "../src/game/data";
import { MAX_PERSISTED_RESOURCE } from "../src/game/resources";
import type { SaveState, SerializedVoyage } from "../src/game/types";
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

function makeContext(overrides: Partial<VoyageSaveContext> = {}): VoyageSaveContext {
  return {
    current: createInitialState(GAME_DATA.config),
    config: GAME_DATA.config,
    hasNode: (id) => KNOWN_NODES.has(id),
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
    module: "Repair Rig",
    carriage: "None",
    crew: "None",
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
    [
      "storyProgress",
      "an unknown status",
      { "p:story": { status: "paused", nodeId: "signal", waiting: false, trace: [] } },
    ],
    ["difficulty", "an unknown id", "nightmare"],
    ["pluginState", "an array", ["x"]],
  ];

  it.each(malformed)("rejects %s when it is %s", (field, _why, value) => {
    expect(validateVoyageSave(payloadWith({ [field]: value }))).toBe(false);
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
    ["huge strings", payloadWith({ module: "x".repeat(100_000), jumpCount: "9".repeat(100_000) })],
    ["unicode", payloadWith({ dimId: "🚂🌌", dimName: "軌道", module: "修復", crew: "クルー" })],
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

describe("serializeVoyage / restoreVoyageSave round-trip", () => {
  it("round-trips a canonical SaveState with resolvable mission and sector ids", () => {
    const state: SaveState = {
      ...createInitialState(GAME_DATA.config),
      jumpCount: 4,
      hull: 12,
      fuel: 7,
      flux: 3,
      rep: 2,
      energy: 1,
      engineTier: 1,
      weaponTier: 0,
      module: "Repair Rig",
      carriage: "None",
      crew: "None",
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
      hull: fc.integer({ min: 0, max: GAME_DATA.config.MAX_HULL }),
      fuel: fc.integer({ min: 0, max: MAX_PERSISTED_RESOURCE }),
      flux: fc.integer({ min: 0, max: MAX_PERSISTED_RESOURCE }),
      rep: fc.integer({ min: 0, max: MAX_PERSISTED_RESOURCE }),
      energy: fc.integer({
        min: 0,
        max: GAME_DATA.config.START_ENERGY + GAME_DATA.config.MAX_TIER,
      }),
      engineTier: fc.integer({ min: 0, max: GAME_DATA.config.MAX_TIER }),
      weaponTier: fc.integer({ min: 0, max: GAME_DATA.config.MAX_TIER }),
      module: shortString,
      carriage: shortString,
      crew: shortString,
      dimId: shortString,
      dimName: shortString,
      isSurveyed: fc.boolean(),
      seenCutscenes: fc.array(shortString, { maxLength: 4 }),
      storyProgress: storyProgressArb,
      pluginState: fc.dictionary(shortString, fc.jsonValue({ maxDepth: 2 }), { maxKeys: 4 }),
      difficulty: fc.constantFrom(...DIFFICULTY_IDS),
      tutorialInProgress: fc.boolean(),
    })
    .map((overrides) => ({ ...createInitialState(GAME_DATA.config), ...overrides }));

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
