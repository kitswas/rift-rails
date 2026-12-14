import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import { MAX_PERSISTED_RESOURCE } from "../src/game/resources";
import type { GameAction } from "../src/game/types";
import { Voyage, createInitialState } from "../src/game/voyage";
import { validateVoyageSave } from "../src/game/voyageSave";

// Settlement must reject actions whose rules carry negative/non-finite
// amounts (plugins can register arbitrary rule functions) without touching state.
function makeVoyage(actionId: string, action: GameAction) {
  const registry = new Registry();
  registry.registerAction(actionId, action);
  const config = TEST_CONTENT.config;
  const conduit = new ConduitDeck({
    runway: TEST_CONTENT.runway,
    sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
    waypointHubInterval: config.WAYPOINT_HUB_INTERVAL,
    adjectives: TEST_CONTENT.procedural.adjectives,
    nouns: TEST_CONTENT.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  const voyage = new Voyage(
    registry,
    config,
    conduit,
    new DifficultyModule({ presets: TEST_CONTENT.difficulties, config }),
    createInitialState(config),
    { random: () => 0.5 },
  );
  return voyage;
}

function snapshot(voyage: Voyage) {
  const { hull, fuel, flux, rep, energy, engineTier, weaponTier } = voyage.state;
  return { hull, fuel, flux, rep, energy, engineTier, weaponTier };
}

describe("voyage state bounds", () => {
  it("floors fractional resources so the HUD never shows decimals", () => {
    const voyage = makeVoyage("noop", { label: "Noop", requires: {}, consumes: [] });
    voyage.state.hull = 12.5;
    voyage.state.fuel = 7.7;
    voyage.state.flux = 9.2;
    voyage.state.rep = 1.9;
    voyage.state.energy = 1.8;

    voyage.enforceStateBounds();

    expect(snapshot(voyage)).toMatchObject({ hull: 12, fuel: 7, flux: 9, rep: 1, energy: 1 });
  });

  it("keeps resources above the old 1M cap serializable", () => {
    const voyage = makeVoyage("noop", { label: "Noop", requires: {}, consumes: [] });
    voyage.state.fuel = Number.MAX_SAFE_INTEGER;
    voyage.state.flux = Number.MAX_SAFE_INTEGER;
    voyage.state.rep = Number.MAX_SAFE_INTEGER;
    voyage.state.jumpCount = Number.MAX_SAFE_INTEGER;

    voyage.enforceStateBounds();

    expect(validateVoyageSave(voyage.serialize() as unknown as Record<string, unknown>)).toBe(true);
  });

  it("clamps every bounded field to an integer in range, idempotently", () => {
    const extremeArb = fc.oneof(
      fc.double(),
      fc.constantFrom(
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
        Number.MAX_SAFE_INTEGER,
        Number.MIN_SAFE_INTEGER,
        0,
        -0,
        1e-9,
      ),
    );
    const extremesArb = fc.record({
      hull: extremeArb,
      fuel: extremeArb,
      flux: extremeArb,
      rep: extremeArb,
      energy: extremeArb,
      engineTier: extremeArb,
      weaponTier: extremeArb,
      jumpCount: extremeArb,
    });
    const pick = (voyage: Voyage) => {
      const { hull, fuel, flux, rep, energy, engineTier, weaponTier, jumpCount } = voyage.state;
      return { hull, fuel, flux, rep, energy, engineTier, weaponTier, jumpCount };
    };

    fc.assert(
      fc.property(extremesArb, (extremes) => {
        const voyage = makeVoyage("noop", { label: "Noop", requires: {}, consumes: [] });
        Object.assign(voyage.state, extremes);
        voyage.enforceStateBounds();

        const once = pick(voyage);
        const bounds: Array<[keyof typeof once, number, number]> = [
          ["hull", 0, voyage.getMaxHull()],
          ["fuel", 0, MAX_PERSISTED_RESOURCE],
          ["flux", 0, MAX_PERSISTED_RESOURCE],
          ["rep", 0, MAX_PERSISTED_RESOURCE],
          ["energy", 0, voyage.getMaxEnergy()],
          ["engineTier", 0, TEST_CONTENT.config.MAX_TIER],
          ["weaponTier", 0, TEST_CONTENT.config.MAX_TIER],
          ["jumpCount", 1, MAX_PERSISTED_RESOURCE],
        ];
        for (const [field, min, max] of bounds) {
          const value = once[field];
          expect(Number.isInteger(value), `${field} is an integer`).toBe(true);
          expect(value, `${field} >= ${min}`).toBeGreaterThanOrEqual(min);
          expect(value, `${field} <= ${max}`).toBeLessThanOrEqual(max);
        }

        voyage.enforceStateBounds();
        expect(pick(voyage)).toEqual(once);
      }),
      { numRuns: 150 },
    );
  });
});

describe("voyage settlement rule guard", () => {
  const settle = (voyage: Voyage, actionId: string) =>
    voyage.settleQuote(voyage.getQuote(actionId));

  it("rejects a consume rule with NaN amount and leaves state unchanged", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const voyage = makeVoyage("bad_nan_consume", {
        label: "Bad NaN Consume",
        requires: {},
        consumes: [{ res: "fuel", amount: () => Number.NaN }],
        produces: [{ res: "flux", amount: () => 5 }],
      });
      const before = snapshot(voyage);
      const quote = voyage.getQuote("bad_nan_consume");
      expect(quote.invalid).toBe("invalid amount for fuel");
      const result = voyage.settleQuote(quote);
      expect(result).toMatchObject({ isMenu: false, success: false });
      expect(snapshot(voyage)).toEqual(before);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("rejects a consume rule with a negative amount and leaves state unchanged", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const voyage = makeVoyage("bad_neg_consume", {
        label: "Bad Negative Consume",
        requires: {},
        consumes: [{ res: "fuel", amount: () => -5 }],
        produces: [{ res: "flux", amount: () => 5 }],
      });
      const before = snapshot(voyage);
      const result = settle(voyage, "bad_neg_consume");
      expect(result).toMatchObject({ isMenu: false, success: false });
      expect(snapshot(voyage)).toEqual(before);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("rejects a produce rule with NaN amount and leaves state unchanged", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const voyage = makeVoyage("bad_nan_produce", {
        label: "Bad NaN Produce",
        requires: {},
        consumes: [{ res: "fuel", amount: () => 1 }],
        produces: [{ res: "flux", amount: () => Number.NaN }],
      });
      const before = snapshot(voyage);
      const result = settle(voyage, "bad_nan_produce");
      expect(result).toMatchObject({ isMenu: false, success: false });
      expect(snapshot(voyage)).toEqual(before);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
