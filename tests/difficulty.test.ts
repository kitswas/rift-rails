import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { GAME_DATA } from "../src/game/data";
import { Registry } from "../src/game/registry";
import type { DifficultyPreset, GameAction } from "../src/game/types";
import { Voyage } from "../src/game/voyage";

function makeVoyage(): Voyage {
  const registry = new Registry();
  for (const [id, def] of Object.entries(GAME_DATA.actions)) {
    registry.registerAction(id, def as GameAction);
  }
  for (const node of Object.values(GAME_DATA.nodes)) registry.registerNode(node.id, node);
  const conduit = new ConduitDeck({
    runway: GAME_DATA.runway,
    sectorPoolCounts: GAME_DATA.sectorPoolCounts,
    waypointHubInterval: GAME_DATA.config.WAYPOINT_HUB_INTERVAL,
    adjectives: GAME_DATA.procedural.adjectives,
    nouns: GAME_DATA.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  return new Voyage(registry, GAME_DATA.config, conduit, undefined, { random: () => 0.5 });
}

describe("difficulty presets", () => {
  it("Normal is the unmodified game", () => {
    const preset = GAME_DATA.difficulties.normal;
    expect(preset.startFuel).toBeUndefined();
    expect(preset.startHull).toBeUndefined();
    expect(preset.huntWinRateDelta ?? 0).toBe(0);
    expect(preset.depthStakeMult ?? 1).toBe(1);
  });

  it("every preset is labelled and keyed by its id", () => {
    for (const [key, preset] of Object.entries(GAME_DATA.difficulties)) {
      expect(preset.id).toBe(key);
      expect(preset.label.length).toBeGreaterThan(0);
    }
  });

  it("resetState applies starting fuel, hull and difficulty", () => {
    const voyage = makeVoyage();
    voyage.resetState(GAME_DATA.difficulties.hard);
    expect(voyage.state.difficulty).toBe("hard");
    expect(voyage.state.fuel).toBe(35);
    expect(voyage.state.hull).toBe(70);
    expect(voyage.state.depthStakeMult).toBe(GAME_DATA.difficulties.hard.depthStakeMult);

    voyage.resetState();
    expect(voyage.state.difficulty).toBe("normal");
    expect(voyage.state.fuel).toBe(GAME_DATA.config.START_FUEL);
    expect(voyage.state.hull).toBe(GAME_DATA.config.MAX_HULL);
    expect(voyage.state.depthStakeMult).toBe(1);
  });

  it("scales depth stakes by difficulty", () => {
    const voyage = makeVoyage();
    const hullRule = { res: "hull", amount: () => 100 };
    const atBandOne = (preset: DifficultyPreset) => {
      voyage.resetState(preset);
      voyage.state.jumpCount = 11;
      voyage.state.dimId = "res";
      return voyage.getActualCost(hullRule);
    };

    const normal = atBandOne(GAME_DATA.difficulties.normal);
    const easy = atBandOne(GAME_DATA.difficulties.easy);
    const hard = atBandOne(GAME_DATA.difficulties.hard);

    expect(easy).toBeLessThan(normal);
    expect(hard).toBeGreaterThan(normal);
  });

  it("starting hull never exceeds the hull ceiling", () => {
    const voyage = makeVoyage();
    voyage.resetState({ ...GAME_DATA.difficulties.easy, startHull: 500 });
    expect(voyage.state.hull).toBe(GAME_DATA.config.MAX_HULL);
  });

  it("hunt win chance follows the difficulty delta", () => {
    const voyage = makeVoyage();
    const action = GAME_DATA.actions.hunt_solitary as GameAction;
    if (!action.probability) throw new Error("hunt_solitary has no probability");
    const base = action.probability(voyage.state, GAME_DATA.config);
    voyage.state.difficulty = "easy";
    expect(action.probability(voyage.state, GAME_DATA.config)).toBeCloseTo(base + 0.1);
    voyage.state.difficulty = "hard";
    expect(action.probability(voyage.state, GAME_DATA.config)).toBeCloseTo(base - 0.1);
  });

  it("round-trips difficulty through save and load", () => {
    const voyage = makeVoyage();
    voyage.resetState(GAME_DATA.difficulties.easy);
    const saved = voyage.serialize();
    expect(saved.difficulty).toBe("easy");
    expect(saved.depthStakeMult).toBe(GAME_DATA.difficulties.easy.depthStakeMult);

    const resumed = makeVoyage();
    resumed.loadState(saved);
    expect(resumed.state.difficulty).toBe("easy");
    expect(resumed.state.depthStakeMult).toBe(GAME_DATA.difficulties.easy.depthStakeMult);
  });

  it("resumes pre-difficulty saves as Normal", () => {
    const voyage = makeVoyage();
    const saved = { ...voyage.serialize(), difficulty: undefined };
    voyage.loadState(saved);
    expect(voyage.state.difficulty).toBe("normal");
  });
});
