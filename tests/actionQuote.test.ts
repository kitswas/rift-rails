import { describe, expect, it, vi } from "vitest";
import {
  resolveActionQuote,
  resolveDesperateQuote,
  resolveForgeQuote,
  resolveMissionQuote,
  resolveSurveyQuote,
  resolveTravelQuote,
  resolveYardQuote,
} from "../src/game/actionQuote";
import { GAME_DATA } from "../src/game/data";
import { DifficultyModule } from "../src/game/difficulty";
import { parseActionDef } from "../src/game/pluginDefs";
import { Registry } from "../src/game/registry";
import { contentRegistry } from "./helpers/contentRegistry";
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
  const registry = contentRegistry();
  registry.registerAction(PLUGIN_ACTION.id, PLUGIN_ACTION);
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
      expect(warn).toHaveBeenCalledWith(
        "[rift-rails:plugins]",
        expect.stringContaining("probability must be a function"),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe("resolveYardQuote", () => {
  const item = GAME_DATA.yard.exo!;

  it("offers an unowned, affordable item", () => {
    const quote = resolveYardQuote({ itemKey: "exo", item, state: makeState({ flux: item.cost }) });
    expect(quote).toMatchObject({
      source: "yard",
      id: "exo",
      label: item.name,
      costs: [{ res: "flux", amount: item.cost }],
      available: true,
      desc: item.desc,
      category: item.type,
      owned: false,
    });
    expect(quote.status).toBeUndefined();
  });

  it("refuses an owned item even with surplus Flux", () => {
    const quote = resolveYardQuote({
      itemKey: "exo",
      item,
      state: makeState({ flux: 999, module: item.name }),
    });
    expect(quote.available).toBe(false);
    expect(quote.owned).toBe(true);
    expect(quote.status).toBe("owned");
    expect(quote.reason).toBe("already equipped");
    expect(quote.requirements).toEqual([
      { key: "module", required: item.name, current: item.name, met: false },
    ]);
  });

  it("refuses an item Flux cannot cover", () => {
    const quote = resolveYardQuote({
      itemKey: "exo",
      item,
      state: makeState({ flux: item.cost - 1 }),
    });
    expect(quote.available).toBe(false);
    expect(quote.reason).toBe("cannot afford flux");
  });
});

describe("resolveMissionQuote", () => {
  const contract = GAME_DATA.missions.supply_delivery!;
  const locked = GAME_DATA.missions.vip_escort!;
  const route = GAME_DATA.missions.supply_run!;

  it("offers an affordable contract and shows its price and pay", () => {
    const quote = resolveMissionQuote({ mission: contract, state: makeState({ fuel: 10 }) });
    expect(quote).toMatchObject({
      source: "mission",
      id: contract.id,
      costs: [{ res: "fuel", amount: contract.costFuel }],
      gains: [
        { res: "flux", amount: contract.rewardFlux },
        { res: "rep", amount: contract.rewardRep },
      ],
      available: true,
      desc: contract.desc,
      steps: 0,
    });
    expect(quote.status).toBeUndefined();
  });

  it("locks a mission below its reputation gate", () => {
    const quote = resolveMissionQuote({ mission: locked, state: makeState({ fuel: 10, rep: 0 }) });
    expect(quote.available).toBe(false);
    expect(quote.status).toBe("locked");
    expect(quote.reason).toBe("locked");
    expect(quote.requirements).toEqual([
      { key: "rep", required: locked.repReq, current: 0, met: false },
    ]);
  });

  it("refuses a mission Fuel cannot cover", () => {
    const quote = resolveMissionQuote({ mission: locked, state: makeState({ fuel: 0, rep: 5 }) });
    expect(quote.available).toBe(false);
    expect(quote.status).toBe("short-fuel");
    expect(quote.reason).toBe("short on fuel");
  });

  it("refuses a route while another route is active", () => {
    const state = makeState({
      fuel: 10,
      mission: {
        id: "active",
        label: "Active",
        steps: ["res"],
        index: 0,
        rewardFlux: 0,
        rewardRep: 0,
      },
    });
    const quote = resolveMissionQuote({ mission: route, state });
    expect(quote.available).toBe(false);
    expect(quote.status).toBe("route-active");
    expect(quote.steps).toBe(route.steps.length);
    expect(quote.reason).toBe("route active");
  });
});

describe("control quote producers", () => {
  it("prices travel from engine tier and gates it on Fuel and permission", () => {
    const rich = resolveTravelQuote({
      state: makeState({ engineTier: 2, fuel: 7 }),
      config: GAME_DATA.config,
      allowed: true,
    });
    expect(rich).toMatchObject({
      source: "travel",
      id: "travel",
      costs: [{ res: "fuel", amount: 7 }],
      available: true,
    });
    expect(
      resolveTravelQuote({
        state: makeState({ fuel: 0 }),
        config: GAME_DATA.config,
        allowed: true,
      }),
    ).toMatchObject({ available: false, reason: "cannot afford fuel" });
    expect(
      resolveTravelQuote({
        state: makeState({ fuel: 99 }),
        config: GAME_DATA.config,
        allowed: false,
      }),
    ).toMatchObject({ available: false, reason: "not allowed" });
  });

  it("prices survey from the Realm's explore cost", () => {
    const quote = resolveSurveyQuote({
      state: makeState({ energy: 1 }),
      exploreCost: 1,
      allowed: true,
    });
    expect(quote).toMatchObject({
      source: "survey",
      id: "survey",
      costs: [{ res: "energy", amount: 1 }],
      available: true,
    });
    expect(
      resolveSurveyQuote({ state: makeState({ energy: 0 }), exploreCost: 1, allowed: true }),
    ).toMatchObject({ available: false, reason: "cannot afford energy" });
  });

  it("prices the Desperate Measure with the difficulty delta and strict Hull gate", () => {
    const preset = rules("normal");
    const base = resolveDesperateQuote({
      state: makeState({ hull: 10 }),
      config: GAME_DATA.config,
      rules: preset,
      allowed: true,
    });
    expect(base).toMatchObject({
      source: "desperate",
      costs: [{ res: "hull", amount: GAME_DATA.config.DESPERATE_HULL_COST }],
      gains: [{ res: "fuel", amount: GAME_DATA.config.DESPERATE_FUEL_YIELD }],
      available: true,
    });
    const raised = resolveDesperateQuote({
      state: makeState({ hull: 10 }),
      config: GAME_DATA.config,
      rules: { ...preset, desperateHullCostDelta: 3 },
      allowed: true,
    });
    expect(raised.costs[0]?.amount).toBe(GAME_DATA.config.DESPERATE_HULL_COST + 3);
    expect(
      resolveDesperateQuote({
        state: makeState({ hull: GAME_DATA.config.DESPERATE_HULL_COST }),
        config: GAME_DATA.config,
        rules: preset,
        allowed: true,
      }).available,
    ).toBe(false);
  });

  it("prices forge tiers from the current tier and reports maxed", () => {
    const engine = resolveForgeQuote({
      tierKey: "engineTier",
      state: makeState({ flux: 15, fuel: 5 }),
      config: GAME_DATA.config,
      allowed: true,
    });
    expect(engine).toMatchObject({
      source: "forge",
      id: "forge_engine",
      costs: [{ res: "flux", amount: GAME_DATA.config.FORGE_BASE_FLUX_COST }],
      available: true,
    });
    expect(engine.requirements).toEqual([
      {
        key: "fuel",
        required: GAME_DATA.config.TRAVEL_BASE_FUEL_COST + GAME_DATA.config.TRAVEL_TIER_MULT,
        current: 5,
        met: true,
      },
    ]);

    const weapon = resolveForgeQuote({
      tierKey: "weaponTier",
      state: makeState({ flux: 15, weaponTier: 1 }),
      config: GAME_DATA.config,
      allowed: true,
    });
    expect(weapon.costs[0]?.amount).toBe(2 * GAME_DATA.config.FORGE_BASE_FLUX_COST);
    expect(weapon.requirements).toEqual([]);

    expect(
      resolveForgeQuote({
        tierKey: "weaponTier",
        state: makeState({ flux: 999, weaponTier: GAME_DATA.config.MAX_TIER }),
        config: GAME_DATA.config,
        allowed: true,
      }),
    ).toMatchObject({ available: false, reason: "maxed", costs: [] });
  });
});
