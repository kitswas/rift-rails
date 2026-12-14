import { describe, expect, it } from "vitest";
import { GAME_DATA, buildGameData } from "../src/game/data";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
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

/** Every object reachable from `value` is frozen; functions are leaves. */
function expectFrozen(value: unknown, path = "content"): void {
  if (value === null || typeof value !== "object") return;
  expect(Object.isFrozen(value), path).toBe(true);
  for (const [key, child] of Object.entries(value)) expectFrozen(child, `${path}.${key}`);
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

  it("deep-freezes every built graph", () => {
    expectFrozen(GAME_DATA);
    expectFrozen(buildGameData());
  });

  it("rejects writes to content", () => {
    const content = buildGameData();
    expect(() => {
      content.config.MAX_HULL = 1;
    }).toThrow(TypeError);
    expect(() => {
      content.difficulties.hard.huntWinRateDelta = 1;
    }).toThrow(TypeError);
    expect(() => {
      content.text.exploreName = () => "";
    }).toThrow(TypeError);
    expect(() => {
      content.nodes.hub!.actions.push("hub_rest");
    }).toThrow(TypeError);
  });

  it("builds independent instances", () => {
    const a = buildGameData();
    const b = buildGameData();
    expect(a).not.toBe(b);
    expect(a.config).not.toBe(b.config);
    expect(a.difficulties.hard).not.toBe(b.difficulties.hard);
    expect(a.text).not.toBe(b.text);
    expect(a.actions).not.toBe(b.actions);
    expect(a.config).toEqual(b.config);
    expect(a.difficulties).toEqual(b.difficulties);
    expect(a.text.btnExploreClosed(1)).toBe("Survey Realm (-1 EN)");
    expect(b.text.btnExploreClosed(1)).toBe("Survey Realm (-1 EN)");
  });

  it("seeds a Registry from content", () => {
    const registry = Registry.from(GAME_DATA);
    expect(registry.getAction("hunt_solitary")).toBe(GAME_DATA.actions.hunt_solitary);
    expect(registry.getNode("hub")).toBe(GAME_DATA.nodes.hub);
    expect(registry.getYardItem("astro")).toBe(GAME_DATA.yard.astro);
    expect(registry.getMission("supply_run")).toBe(GAME_DATA.missions.supply_run);
    expect(registry.getTheme("Crimson")).toBe(GAME_DATA.procedural.themes.Crimson);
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
