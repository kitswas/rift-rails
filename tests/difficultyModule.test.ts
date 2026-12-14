import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import type { DifficultyModuleOptions } from "../src/game/difficulty";
import { DIFFICULTY_IDS } from "../src/game/types";
import type { DifficultyPreset } from "../src/game/types";

const CONFIG = TEST_CONTENT.config;
const BASELINE = TEST_CONTENT.sectorPoolCounts;

/** A read-only copy of the shipped presets; tests never mutate TEST_CONTENT. */
function shippedPresets(): Record<string, DifficultyPreset> {
  const presets: Record<string, DifficultyPreset> = {};
  for (const [id, preset] of Object.entries(TEST_CONTENT.difficulties)) presets[id] = preset;
  return presets;
}

/** Local fixture presets, independent of the shipped data. */
function fixturePresets(): Record<string, DifficultyPreset> {
  return {
    normal: { id: "normal", label: "Standard" },
    easy: {
      id: "easy",
      label: "Casual",
      startFuel: 13,
      huntWinRateDelta: 0.19,
      hubCostDelta: -1,
      sectorPoolCounts: { res: 4, hunt: 3, maze: 2 },
    },
    hard: {
      id: "hard",
      label: "Survival",
      startFuel: 5,
      huntWinRateDelta: -0.2,
      hullDamageDelta: 2,
      hubCostDelta: 2,
    },
  };
}

function makeModule(overrides: Partial<DifficultyModuleOptions> = {}): DifficultyModule {
  return new DifficultyModule({
    presets: fixturePresets(),
    config: CONFIG,
    baselineSectorPoolCounts: BASELINE,
    ...overrides,
  });
}

describe("DifficultyModule", () => {
  it("Standard is the identity", () => {
    expect(makeModule().rules("normal")).toEqual({
      id: "normal",
      startFuel: CONFIG.START_FUEL,
      startHull: CONFIG.MAX_HULL,
      huntWinRateDelta: 0,
      hullDamageDelta: 0,
      hubCostDelta: 0,
      desperateHullCostDelta: 0,
      sectorPoolCounts: BASELINE,
    });
  });

  it("maps the shipped preset fields", () => {
    const module = new DifficultyModule({
      presets: shippedPresets(),
      config: CONFIG,
      baselineSectorPoolCounts: BASELINE,
    });
    expect(module.rules("easy")).toMatchObject({
      id: "easy",
      startFuel: 13,
      startHull: CONFIG.MAX_HULL,
      huntWinRateDelta: 0.19,
      hullDamageDelta: 0,
      hubCostDelta: -1,
      desperateHullCostDelta: 0,
      sectorPoolCounts: { res: 4, hunt: 3, maze: 2 },
    });
    expect(module.rules("hard")).toMatchObject({
      id: "hard",
      startFuel: 5,
      huntWinRateDelta: -0.2,
      hullDamageDelta: 2,
      hubCostDelta: 2,
    });
  });

  it("lists the shipped ids in canonical order", () => {
    const module = new DifficultyModule({ presets: shippedPresets(), config: CONFIG });
    expect(module.ids()).toEqual([...DIFFICULTY_IDS]);
  });

  it("does not list presets registered under a non-baseline id", () => {
    const presets = fixturePresets();
    presets.nightmare = { ...presets.hard!, label: "Nightmare" };
    const module = makeModule({ presets });
    expect(module.ids()).toEqual([...DIFFICULTY_IDS]);
    expect(module.has("nightmare")).toBe(true);
    expect(module.label("nightmare")).toBe("Nightmare");
    expect(module.rules("nightmare")).toEqual(module.rules("hard"));
  });

  it("resolves undefined and unknown ids to the fallback", () => {
    const module = makeModule();
    expect(module.rules(undefined)).toEqual(module.rules("normal"));
    expect(module.rules("nightmare")).toEqual(module.rules("normal"));
    expect(module.rules("")).toEqual(module.rules("normal"));
    expect(module.label(undefined)).toBe("Standard");
    expect(module.label("nightmare")).toBe("Standard");
    expect(module.has("normal")).toBe(true);
    expect(module.has("nightmare")).toBe(false);
  });

  it("exposes presets for presentation, resolving unknown ids to the fallback", () => {
    const module = makeModule();
    expect(module.preset("easy")).toEqual(fixturePresets().easy);
    expect(module.preset("nightmare")).toEqual(fixturePresets().normal);
    expect(module.preset(undefined)).toEqual(fixturePresets().normal);
    const hardFallback = makeModule({ fallbackId: "hard" });
    expect(hardFallback.preset("nightmare")).toEqual(fixturePresets().hard);
  });

  it("honours a custom fallback id", () => {
    const module = makeModule({ fallbackId: "hard" });
    expect(module.rules(undefined)).toEqual(module.rules("hard"));
    expect(module.rules("nightmare")).toEqual(module.rules("hard"));
    expect(module.label("nightmare")).toBe("Survival");
  });

  it("treats inherited object keys as unknown ids", () => {
    const module = makeModule();
    for (const id of ["toString", "constructor", "__proto__"]) {
      expect(module.has(id)).toBe(false);
      expect(module.rules(id)).toEqual(module.rules("normal"));
      expect(module.label(id)).toBe("Standard");
    }
  });

  it("clamps starting hull to the hull ceiling", () => {
    const presets = fixturePresets();
    presets.easy = { ...presets.easy!, startHull: CONFIG.MAX_HULL + 500 };
    presets.hard = { ...presets.hard!, startHull: 7 };
    const module = makeModule({ presets });
    expect(module.rules("easy").startHull).toBe(CONFIG.MAX_HULL);
    expect(module.rules("hard").startHull).toBe(7);
    expect(module.rules("normal").startHull).toBe(CONFIG.MAX_HULL);
  });

  it("merges sector pool counts over the baseline", () => {
    const baseline = { res: 3, hunt: 3, maze: 3 };
    const presets: Record<string, DifficultyPreset> = {
      normal: { id: "normal", label: "Standard" },
      easy: { id: "easy", label: "Casual", sectorPoolCounts: { res: 4, maze: 1, rift: 2 } },
    };
    const module = makeModule({ presets, baselineSectorPoolCounts: baseline });
    expect(module.rules("easy").sectorPoolCounts).toEqual({ res: 4, hunt: 3, maze: 1, rift: 2 });
    expect(module.rules("normal").sectorPoolCounts).toEqual({ res: 3, hunt: 3, maze: 3 });
    expect(baseline).toEqual({ res: 3, hunt: 3, maze: 3 });

    const bare = new DifficultyModule({ presets, config: CONFIG });
    expect(bare.rules("easy").sectorPoolCounts).toEqual({ res: 4, maze: 1, rift: 2 });
  });

  it("returns fresh sector counts on every call", () => {
    const module = makeModule();
    module.rules("easy").sectorPoolCounts.res = 99;
    expect(module.rules("easy").sectorPoolCounts.res).toBe(4);
    expect(BASELINE.res).toBe(3);
  });

  it("never mutates its inputs", () => {
    const presets = fixturePresets();
    const baseline = { ...BASELINE };
    const before = JSON.stringify({ presets, baseline });
    const module = new DifficultyModule({
      presets,
      config: CONFIG,
      baselineSectorPoolCounts: baseline,
    });
    module.ids();
    module.has("easy");
    module.label("hard");
    module.rules("easy");
    module.rules(undefined);
    expect(JSON.stringify({ presets, baseline })).toBe(before);
  });

  it("keeps two modules over cloned tables independent", () => {
    const presetsA = structuredClone(fixturePresets());
    const presetsB = structuredClone(fixturePresets());
    const baselineA = { res: 3, hunt: 3, maze: 3 };
    const baselineB = { res: 3, hunt: 3, maze: 3 };
    const a = new DifficultyModule({
      presets: presetsA,
      config: CONFIG,
      baselineSectorPoolCounts: baselineA,
    });
    const b = new DifficultyModule({
      presets: presetsB,
      config: CONFIG,
      baselineSectorPoolCounts: baselineB,
    });

    presetsA.easy!.startFuel = 99;
    baselineA.res = 9;
    a.rules("easy").sectorPoolCounts.hunt = 7;

    expect(b.rules("easy").startFuel).toBe(13);
    expect(b.rules("easy").sectorPoolCounts).toEqual({ res: 4, hunt: 3, maze: 2 });
    expect(b.rules("normal").sectorPoolCounts).toEqual({ res: 3, hunt: 3, maze: 3 });
    expect(presetsB.easy!.startFuel).toBe(13);
  });
});

describe("DifficultyModule properties", () => {
  const finiteDouble = fc.double({ noNaN: true, noDefaultInfinity: true });

  it("never throws for arbitrary ids", () => {
    const module = makeModule();
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.constant(undefined)), (id) => {
        expect(() => module.rules(id)).not.toThrow();
        expect(() => module.label(id)).not.toThrow();
        if (id === undefined || !module.has(id)) {
          expect(module.rules(id)).toEqual(module.rules("normal"));
        }
      }),
      { numRuns: 150 },
    );
  });

  it("keeps every numeric field finite for finite preset numbers", () => {
    fc.assert(
      fc.property(
        fc.record({
          startFuel: finiteDouble,
          startHull: finiteDouble,
          huntWinRateDelta: finiteDouble,
          hullDamageDelta: finiteDouble,
          hubCostDelta: finiteDouble,
          desperateHullCostDelta: finiteDouble,
        }),
        (fields) => {
          const presets: Record<string, DifficultyPreset> = {
            normal: { id: "normal", label: "Standard" },
            custom: { id: "easy", label: "Custom", ...fields },
          };
          const module = new DifficultyModule({
            presets,
            config: CONFIG,
            baselineSectorPoolCounts: { res: 3 },
          });
          const rules = module.rules("custom");
          for (const value of [
            rules.startFuel,
            rules.startHull,
            rules.huntWinRateDelta,
            rules.hullDamageDelta,
            rules.hubCostDelta,
            rules.desperateHullCostDelta,
            ...Object.values(rules.sectorPoolCounts),
          ]) {
            expect(Number.isFinite(value)).toBe(true);
          }
          expect(rules.startHull).toBeLessThanOrEqual(CONFIG.MAX_HULL);
        },
      ),
      { numRuns: 150 },
    );
  });
});
