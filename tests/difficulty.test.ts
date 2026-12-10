import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { GAME_DATA } from "../src/game/data";
import { Registry } from "../src/game/registry";
import type { GameAction } from "../src/game/types";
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
  });

  it("every preset starts at full hull", () => {
    for (const preset of Object.values(GAME_DATA.difficulties)) {
      expect(preset.startHull).toBeUndefined();
    }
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
    expect(voyage.state.fuel).toBe(7);
    expect(voyage.state.hull).toBe(GAME_DATA.config.MAX_HULL);

    voyage.resetState();
    expect(voyage.state.difficulty).toBe("normal");
    expect(voyage.state.fuel).toBe(GAME_DATA.config.START_FUEL);
    expect(voyage.state.hull).toBe(GAME_DATA.config.MAX_HULL);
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
    expect(action.probability(voyage.state, GAME_DATA.config)).toBeCloseTo(
      base + (GAME_DATA.difficulties.easy.huntWinRateDelta ?? 0),
    );
    voyage.state.difficulty = "hard";
    expect(action.probability(voyage.state, GAME_DATA.config)).toBeCloseTo(
      base + (GAME_DATA.difficulties.hard.huntWinRateDelta ?? 0),
    );
  });

  it("round-trips difficulty through save and load", () => {
    const voyage = makeVoyage();
    voyage.resetState(GAME_DATA.difficulties.easy);
    const saved = voyage.serialize();
    expect(saved.difficulty).toBe("easy");

    const resumed = makeVoyage();
    resumed.loadState(saved);
    expect(resumed.state.difficulty).toBe("easy");
  });

  it("resumes pre-difficulty saves as Normal", () => {
    const voyage = makeVoyage();
    const saved = { ...voyage.serialize(), difficulty: undefined };
    voyage.loadState(saved);
    expect(voyage.state.difficulty).toBe("normal");
  });
});
