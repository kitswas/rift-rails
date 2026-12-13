import { describe, expect, it, vi } from "vitest";
import { resolveActionQuote } from "../src/game/actionQuote";
import { GAME_DATA } from "../src/game/data";
import { DifficultyModule } from "../src/game/difficulty";
import { parseActionDef } from "../src/game/pluginDefs";
import { Registry } from "../src/game/registry";
import type { GameAction, SaveState } from "../src/game/types";
import { createInitialState } from "../src/game/voyage";

const normalizedPluginAction = parseActionDef({
  id: "salvage-spoil",
  label: "Salvage Spoil",
  requires: { hull: 5 },
  consumes: [{ res: "energy", amount: 1 }],
  produces: [{ res: "flux", amount: 4 }],
  failConsumes: [{ res: "hull", amount: 2 }],
});
if (!normalizedPluginAction) throw new Error("plugin action failed to normalize");
const PLUGIN_ACTION = normalizedPluginAction;

function makeRegistry(): Registry {
  const registry = new Registry();
  for (const [id, def] of Object.entries(GAME_DATA.actions)) registry.registerAction(id, def);
  registry.registerAction(PLUGIN_ACTION.id, PLUGIN_ACTION);
  for (const [key, item] of Object.entries(GAME_DATA.yard)) registry.registerYardItem(key, item);
  return registry;
}

const rules = (id: string = "normal") =>
  new DifficultyModule({
    presets: GAME_DATA.difficulties,
    config: GAME_DATA.config,
    baselineSectorPoolCounts: GAME_DATA.sectorPoolCounts,
  }).rules(id);

function makeState(overrides: Partial<SaveState> = {}): SaveState {
  return {
    ...createInitialState(GAME_DATA.config),
    phase: "ENCOUNTER",
    ...overrides,
  };
}

function quote(actionId: string, overrides: Partial<SaveState> = {}, difficulty = "normal") {
  return resolveActionQuote({
    actionId,
    state: makeState(overrides),
    config: GAME_DATA.config,
    rules: rules(difficulty),
    registry: makeRegistry(),
  });
}

describe("resolveActionQuote", () => {
  it("resolves a full quote from the pre-action snapshot", () => {
    expect(quote("res_harvest", { energy: 2, flux: 5 })).toEqual({
      source: "encounter",
      id: "res_harvest",
      label: "Safe Harvest",
      uiClass: GAME_DATA.dom.classes.btnEnergy,
      requirements: [],
      costs: [{ res: "energy", amount: GAME_DATA.config.RES_HARVEST_ENERGY }],
      gains: [{ res: "flux", amount: GAME_DATA.config.RES_HARVEST_FLUX }],
      failCosts: [],
      odds: null,
      available: true,
    });
  });

  it("applies Exoplating to Hull costs and fail costs, never to gains", () => {
    const bare = quote("res_drill", { hull: 10, energy: 2 });
    const exo = quote("res_drill", { hull: 10, energy: 2, module: "Exoplating" });

    expect(bare.costs).toEqual([
      { res: "energy", amount: GAME_DATA.config.RES_DRILL_ENERGY },
      { res: "hull", amount: GAME_DATA.config.RES_DRILL_HULL_DMG },
    ]);
    expect(exo.costs[1]?.amount).toBe(
      Math.round(GAME_DATA.config.RES_DRILL_HULL_DMG * GAME_DATA.config.EXO_DMG_MULT),
    );
    expect(exo.gains).toEqual(bare.gains);

    const hunt = quote("hunt_solitary", { energy: 1 });
    const huntExo = quote("hunt_solitary", { energy: 1, module: "Exoplating" });
    expect(huntExo.failCosts[0]?.amount).toBe(
      Math.round((hunt.failCosts[0]?.amount ?? 0) * GAME_DATA.config.EXO_DMG_MULT),
    );
  });

  it("reads difficulty from the injected rules", () => {
    const normal = quote("hub_rest", { flux: 10 });
    const easy = quote("hub_rest", { flux: 10 }, "easy");
    const hard = quote("hub_rest", { flux: 10 }, "hard");

    expect(normal.costs[0]?.amount).toBe(GAME_DATA.config.HUB_REST_FLUX_COST);
    expect(easy.costs[0]?.amount).toBe(GAME_DATA.config.HUB_REST_FLUX_COST - 1);
    expect(hard.costs[0]?.amount).toBe(GAME_DATA.config.HUB_REST_FLUX_COST + 2);
    expect(quote("hunt_solitary", { energy: 1 }, "easy").odds).toBe(
      Math.min(1, (quote("hunt_solitary", { energy: 1 }).odds ?? 0) + 0.19),
    );
  });

  it("reports unmet requirements without blocking the other fields", () => {
    const result = quote("hunt_deep", { energy: 2, weaponTier: 0 });

    expect(result.available).toBe(false);
    expect(result.reason).toBe("requires weaponTier");
    expect(result.requirements).toEqual([
      {
        key: "weaponTier",
        required: GAME_DATA.config.HUNT_DEEP_WPN_REQ,
        current: 0,
        met: false,
      },
    ]);
    expect(result.costs).toEqual([{ res: "energy", amount: GAME_DATA.config.HUNT_DEEP_ENERGY }]);
    expect(result.odds).not.toBeNull();
  });

  it("rejects unaffordable costs even when requirements pass", () => {
    const result = quote("hunt_pack", { energy: GAME_DATA.config.HUNT_PACK_ENERGY - 1 });
    expect(result.available).toBe(false);
    expect(result.reason).toBe("cannot afford energy");
  });

  it("keeps exact odds and fail costs for probabilistic actions", () => {
    const result = quote("hunt_solitary", { energy: 1, weaponTier: 2 });
    expect(result.odds).toBeGreaterThan(0);
    expect(result.odds).toBeLessThan(1);
    expect(result.failCosts).toEqual([{ res: "hull", amount: 4 }]);
  });

  it("resolves menu actions to their target phase", () => {
    const result = quote("hub_yard");
    expect(result.menuTarget).toBe(GAME_DATA.phases.yard_root);
    expect(result.costs).toEqual([]);
    expect(result.odds).toBeNull();
    expect(quote("hub_mission").menuTarget).toBe(GAME_DATA.phases.mission_board);
  });

  it("resolves a normalized plugin action through the same rules", () => {
    const result = quote(PLUGIN_ACTION.id, { hull: 10, energy: 1 });
    expect(result).toMatchObject({
      id: PLUGIN_ACTION.id,
      label: "Salvage Spoil",
      requirements: [{ key: "hull", required: 5, current: 10, met: true }],
      costs: [{ res: "energy", amount: 1 }],
      gains: [{ res: "flux", amount: 4 }],
      failCosts: [{ res: "hull", amount: 2 }],
      odds: null,
      available: true,
    });
  });

  it("returns an unavailable quote for an unknown action", () => {
    expect(quote("no_such_action")).toMatchObject({
      id: "no_such_action",
      label: "no_such_action",
      available: false,
      reason: "unknown action",
      odds: null,
    });
  });

  it("flags invalid rule amounts with the settlement guard's message", () => {
    const registry = makeRegistry();
    const bad: GameAction = {
      label: "Bad",
      requires: {},
      consumes: [{ res: "hull", amount: () => Number.NaN }],
    };
    registry.registerAction("bad", bad);
    const result = resolveActionQuote({
      actionId: "bad",
      state: makeState(),
      config: GAME_DATA.config,
      rules: rules(),
      registry,
    });
    expect(result.available).toBe(false);
    expect(result.invalid).toBe("invalid amount for hull");
    expect(result.reason).toBe("invalid action");
  });

  it("does not mutate the state it resolves from", () => {
    const state = makeState({ hull: 10, energy: 2, flux: 3 });
    const before = structuredClone(state);
    const registry = makeRegistry();
    for (const id of ["res_drill", "hunt_solitary", "hub_rest", "salvage-spoil"]) {
      resolveActionQuote({
        actionId: id,
        state,
        config: GAME_DATA.config,
        rules: rules(),
        registry,
      });
    }
    expect(state).toEqual(before);
  });
});

describe("parseActionDef", () => {
  it("rejects a numeric probability at the parse boundary", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(parseActionDef({ id: "risky", label: "Risky", probability: 0.5 })).toBeNull();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("[rift-rails:plugins]"));
    } finally {
      warn.mockRestore();
    }
  });
});
