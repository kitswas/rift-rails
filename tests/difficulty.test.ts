import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import { contentRegistry } from "./helpers/contentRegistry";
import type { DifficultyPreset, GameAction } from "../src/game/types";
import { Voyage } from "../src/game/voyage";
import { resolveDesperateQuote } from "../src/game/actionQuote";

function makeModule(
  presets: Record<string, DifficultyPreset> = TEST_CONTENT.difficulties,
): DifficultyModule {
  return new DifficultyModule({
    presets,
    config: TEST_CONTENT.config,
    baselineSectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
  });
}

function makeVoyage(difficulty: DifficultyModule = makeModule()): {
  voyage: Voyage;
  conduit: ConduitDeck;
} {
  const registry = contentRegistry();
  const conduit = new ConduitDeck({
    runway: TEST_CONTENT.runway,
    sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
    waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
    adjectives: TEST_CONTENT.procedural.adjectives,
    nouns: TEST_CONTENT.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  return {
    voyage: new Voyage(registry, TEST_CONTENT.config, conduit, difficulty, undefined, {
      random: () => 0.5,
    }),
    conduit,
  };
}

describe("difficulty presets", () => {
  it("Normal is the unmodified game", () => {
    const preset = TEST_CONTENT.difficulties.normal;
    expect(preset.startFuel).toBeUndefined();
    expect(preset.startHull).toBeUndefined();
    expect(preset.huntWinRateDelta ?? 0).toBe(0);
    expect(preset.hullDamageDelta ?? 0).toBe(0);
    expect(preset.hubCostDelta ?? 0).toBe(0);
    expect(preset.desperateHullCostDelta ?? 0).toBe(0);
    expect(preset.sectorPoolCounts).toBeUndefined();
  });

  it("every preset starts at full hull", () => {
    for (const preset of Object.values(TEST_CONTENT.difficulties)) {
      expect(preset.startHull).toBeUndefined();
    }
  });

  it("every preset is labelled and keyed by its id", () => {
    for (const [key, preset] of Object.entries(TEST_CONTENT.difficulties)) {
      expect(preset.id).toBe(key);
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.identity?.length).toBeGreaterThan(0);
    }
  });

  it("resetState applies starting fuel, hull and difficulty", () => {
    const { voyage } = makeVoyage();
    voyage.resetState("hard");
    expect(voyage.state.difficulty).toBe("hard");
    expect(voyage.state.fuel).toBe(5);
    expect(voyage.state.hull).toBe(TEST_CONTENT.config.MAX_HULL);

    voyage.resetState();
    expect(voyage.state.difficulty).toBe("normal");
    expect(voyage.state.fuel).toBe(TEST_CONTENT.config.START_FUEL);
    expect(voyage.state.hull).toBe(TEST_CONTENT.config.MAX_HULL);
  });

  it("starting hull never exceeds the hull ceiling", () => {
    const presets = {
      ...TEST_CONTENT.difficulties,
      easy: { ...TEST_CONTENT.difficulties.easy, startHull: 500 },
    };
    const { voyage } = makeVoyage(makeModule(presets));
    voyage.resetState("easy");
    expect(voyage.state.hull).toBe(TEST_CONTENT.config.MAX_HULL);
  });

  it("hunt win chance follows the difficulty delta", () => {
    const { voyage } = makeVoyage();
    const action = TEST_CONTENT.actions.hunt_solitary as GameAction;
    if (!action.probability) throw new Error("hunt_solitary has no probability");
    const base = action.probability(voyage.state, TEST_CONTENT.config, voyage.getDifficultyRules());
    voyage.state.difficulty = "easy";
    expect(
      action.probability(voyage.state, TEST_CONTENT.config, voyage.getDifficultyRules()),
    ).toBeCloseTo(base + (TEST_CONTENT.difficulties.easy.huntWinRateDelta ?? 0));
    voyage.state.difficulty = "hard";
    expect(
      action.probability(voyage.state, TEST_CONTENT.config, voyage.getDifficultyRules()),
    ).toBeCloseTo(base + (TEST_CONTENT.difficulties.hard.huntWinRateDelta ?? 0));
  });

  it("hazard Hull damage, Hub service costs, and Desperate cost follow difficulty levers", () => {
    const { voyage } = makeVoyage();
    const blastHull = () =>
      voyage.getQuote("maze_blast").costs.find((c) => c.res === "hull")?.amount;
    const restFlux = () => voyage.getQuote("hub_rest").costs.find((c) => c.res === "flux")?.amount;
    const desperateHull = () =>
      resolveDesperateQuote({
        state: voyage.state,
        config: TEST_CONTENT.config,
        rules: voyage.getDifficultyRules(),
        allowed: true,
      }).costs.find((c) => c.res === "hull")?.amount;

    voyage.resetState("normal");
    expect(blastHull()).toBe(TEST_CONTENT.config.MAZE_BLAST_BASE_DMG);
    expect(restFlux()).toBe(TEST_CONTENT.config.HUB_REST_FLUX_COST);
    expect(desperateHull()).toBe(TEST_CONTENT.config.DESPERATE_HULL_COST);

    voyage.resetState("easy");
    expect(restFlux()).toBe(TEST_CONTENT.config.HUB_REST_FLUX_COST - 1);

    voyage.resetState("hard");
    expect(blastHull()).toBe(TEST_CONTENT.config.MAZE_BLAST_BASE_DMG + 2);
    expect(restFlux()).toBe(TEST_CONTENT.config.HUB_REST_FLUX_COST + 2);
    expect(desperateHull()).toBe(TEST_CONTENT.config.DESPERATE_HULL_COST);
  });

  it("applies a Desperate Measure Hull cost delta", () => {
    const presets: Record<string, DifficultyPreset> = {
      ...TEST_CONTENT.difficulties,
      normal: { ...TEST_CONTENT.difficulties.normal, desperateHullCostDelta: 2 },
    };
    const { voyage } = makeVoyage(makeModule(presets));
    voyage.resetState("normal");
    expect(
      resolveDesperateQuote({
        state: voyage.state,
        config: TEST_CONTENT.config,
        rules: voyage.getDifficultyRules(),
        allowed: true,
      }).costs.find((c) => c.res === "hull")?.amount,
    ).toBe(TEST_CONTENT.config.DESPERATE_HULL_COST + 2);
  });

  it("sector pool counts apply per difficulty on reset and restore on load", () => {
    const { voyage, conduit } = makeVoyage();
    voyage.resetState("easy");
    const casualRes = conduit.sectorBag.filter((id) => id === "res").length;
    const casualHunt = conduit.sectorBag.filter((id) => id === "hunt").length;
    expect(casualRes).toBe(4);
    expect(casualHunt).toBe(3);

    const saved = voyage.serialize();
    const { voyage: resumed, conduit: resumedConduit } = makeVoyage();
    resumed.loadState(saved);
    expect(resumedConduit.createShuffledSectorBag().filter((id) => id === "res").length).toBe(4);
  });

  it("round-trips difficulty through save and load", () => {
    const { voyage } = makeVoyage();
    voyage.resetState("easy");
    const saved = voyage.serialize();
    expect(saved.difficulty).toBe("easy");

    const { voyage: resumed } = makeVoyage();
    resumed.loadState(saved);
    expect(resumed.state.difficulty).toBe("easy");
  });

  it("resumes pre-difficulty saves as Normal", () => {
    const { voyage } = makeVoyage();
    const saved = voyage.serialize();
    delete saved.difficulty;
    voyage.loadState(saved);
    expect(voyage.state.difficulty).toBe("normal");
  });
});
