import { describe, expect, it } from "vitest";
import { GAME_DATA, buildGameData } from "../src/game/data";
import { DifficultyModule } from "../src/game/difficulty";
import type { DifficultyId } from "../src/game/types";
import { createInitialState } from "../src/game/voyage";

function stateAt(difficulty: DifficultyId) {
  const state = createInitialState(GAME_DATA.config);
  state.difficulty = difficulty;
  return state;
}

function rulesFor(data: ReturnType<typeof buildGameData>, state: ReturnType<typeof stateAt>) {
  return new DifficultyModule({
    presets: data.difficulties,
    config: data.config,
    baselineSectorPoolCounts: data.sectorPoolCounts,
  }).rules(state.difficulty);
}

describe("buildGameData", () => {
  it("defaults equal the shipped values", () => {
    expect(buildGameData().config).toEqual(GAME_DATA.config);
    expect(buildGameData().difficulties).toEqual(GAME_DATA.difficulties);
    expect(GAME_DATA.config.MAX_HULL).toBe(20);
    expect(GAME_DATA.config.START_FUEL).toBe(10);
    expect(GAME_DATA.difficulties.normal.label).toBe("Standard");
    expect(GAME_DATA.difficulties.easy.huntWinRateDelta).toBe(0.19);
    expect(GAME_DATA.difficulties.hard.hullDamageDelta).toBe(2);
    expect(GAME_DATA.actions.hunt_solitary?.label).toBe("Engage Solitary Beast");
    expect(GAME_DATA.text.btnExploreClosed(1)).toBe("Survey Realm (-1 EN)");
  });

  it("builds independent instances", () => {
    const a = buildGameData();
    const b = buildGameData();
    a.difficulties.hard.huntWinRateDelta = 0.9;
    a.difficulties.easy.sectorPoolCounts!.res = 99;
    a.config.MAX_HULL = 1;
    a.text.exploreName = () => "Mutated";

    expect(b.difficulties.hard.huntWinRateDelta).toBe(-0.2);
    expect(b.difficulties.easy.sectorPoolCounts?.res).toBe(4);
    expect(b.config.MAX_HULL).toBe(20);
    // Text closures read their own instance's text, not the module constant.
    expect(a.text.btnExploreClosed(1)).toBe("Mutated (-1 EN)");
    expect(b.text.btnExploreClosed(1)).toBe("Survey Realm (-1 EN)");
  });

  it("applies difficulty overrides before actions close over them", () => {
    const state = stateAt("hard");
    const base = buildGameData();
    const overridden = buildGameData({ difficulties: { hard: { huntWinRateDelta: 0.3 } } });

    expect(overridden.difficulties.hard.label).toBe("Survival");
    expect(overridden.difficulties.hard.hullDamageDelta).toBe(2);

    const baseChance = base.actions.hunt_solitary!.probability!(
      state,
      base.config,
      rulesFor(base, state),
    );
    const overriddenChance = overridden.actions.hunt_solitary!.probability!(
      state,
      overridden.config,
      rulesFor(overridden, state),
    );
    expect(overriddenChance).toBeCloseTo(baseChance + (0.3 - -0.2));
  });

  it("applies config overrides before actions close over them", () => {
    const state = stateAt("normal");
    const base = buildGameData();
    const overridden = buildGameData({
      config: { HUNT_SOLITARY_WIN_RATE: 0.9, HUNT_DEEP_WPN_REQ: 5 },
    });

    expect(overridden.actions.hunt_deep?.requires.weaponTier).toBe(5);

    const baseChance = base.actions.hunt_solitary!.probability!(
      state,
      base.config,
      rulesFor(base, state),
    );
    const overriddenChance = overridden.actions.hunt_solitary!.probability!(
      state,
      overridden.config,
      rulesFor(overridden, state),
    );
    expect(overriddenChance).toBeGreaterThan(baseChance);
  });
});
