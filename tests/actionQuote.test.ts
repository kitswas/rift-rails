import { describe, expect, it, vi } from "vitest";
import {
  resolveActionQuote,
  resolveForgeQuote,
  resolveMissionQuote,
  resolveSurveyQuote,
  resolveTravelQuote,
  resolveYardQuote,
} from "../src/game/actionQuote";
import { TEST_CONTENT } from "./helpers/content";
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
    presets: TEST_CONTENT.difficulties,
    config: TEST_CONTENT.config,
    baselineSectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
  }).rules(id);

function makeState(overrides: Partial<SaveState> = {}): SaveState {
  return {
    ...createInitialState(TEST_CONTENT.config),
    phase: "ENCOUNTER",
    ...overrides,
  };
}

function quote(actionId: string, overrides: Partial<SaveState> = {}, difficulty = "normal") {
  return resolveActionQuote({
    actionId,
    state: makeState(overrides),
    config: TEST_CONTENT.config,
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
      uiClass: TEST_CONTENT.dom.classes.btnEnergy,
      requirements: [],
      costs: [{ res: "energy", amount: TEST_CONTENT.config.RES_HARVEST_ENERGY }],
      gains: [{ res: "flux", amount: TEST_CONTENT.config.RES_HARVEST_FLUX }],
      failCosts: [],
      odds: null,
      available: true,
    });
  });

  it("applies Exoplating to Hull costs and fail costs, never to gains", () => {
    const bare = quote("res_drill", { hull: 10, energy: 2 });
    const exo = quote("res_drill", { hull: 10, energy: 2, modules: ["Exoplating"] });

    expect(bare.costs).toEqual([
      { res: "energy", amount: TEST_CONTENT.config.RES_DRILL_ENERGY },
      { res: "hull", amount: TEST_CONTENT.config.RES_DRILL_HULL_DMG },
    ]);
    expect(exo.costs[1]?.amount).toBe(
      Math.round(TEST_CONTENT.config.RES_DRILL_HULL_DMG * TEST_CONTENT.config.EXO_DMG_MULT),
    );
    expect(exo.gains).toEqual(bare.gains);

    const hunt = quote("hunt_solitary", { energy: 1 });
    const huntExo = quote("hunt_solitary", { energy: 1, modules: ["Exoplating"] });
    expect(huntExo.failCosts[0]?.amount).toBe(
      Math.round((hunt.failCosts[0]?.amount ?? 0) * TEST_CONTENT.config.EXO_DMG_MULT),
    );
  });

  it("reads difficulty from the injected rules", () => {
    const normal = quote("hub_rest", { flux: 10 });
    const easy = quote("hub_rest", { flux: 10 }, "easy");
    const hard = quote("hub_rest", { flux: 10 }, "hard");

    expect(normal.costs[0]?.amount).toBe(TEST_CONTENT.config.HUB_REST_FLUX_COST);
    expect(easy.costs[0]?.amount).toBe(TEST_CONTENT.config.HUB_REST_FLUX_COST - 1);
    expect(hard.costs[0]?.amount).toBe(TEST_CONTENT.config.HUB_REST_FLUX_COST + 4);
    expect(quote("hunt_solitary", { energy: 1 }, "normal").odds).toBe(0.81);
    expect(quote("hunt_solitary", { energy: 1 }, "easy").odds).toBe(0.79);
    expect(quote("hunt_solitary", { energy: 1 }, "hard").odds).toBe(0.35);
  });

  it("reports unmet requirements without blocking the other fields", () => {
    const result = quote("hunt_deep", { energy: 2, weaponTier: 0 });

    expect(result.available).toBe(false);
    expect(result.reason).toBe("requires weaponTier");
    expect(result.requirements).toEqual([
      {
        key: "weaponTier",
        required: TEST_CONTENT.config.HUNT_DEEP_WPN_REQ,
        current: 0,
        met: false,
      },
    ]);
    expect(result.costs).toEqual([{ res: "energy", amount: TEST_CONTENT.config.HUNT_DEEP_ENERGY }]);
    expect(result.odds).not.toBeNull();
  });

  it("rejects unaffordable costs even when requirements pass", () => {
    const result = quote("hunt_pack", { energy: TEST_CONTENT.config.HUNT_PACK_ENERGY - 1 });
    expect(result.available).toBe(false);
    expect(result.reason).toBe("cannot afford energy");
  });

  it("keeps exact odds and fail costs for probabilistic actions", () => {
    const result = quote("hunt_solitary", { energy: 1, weaponTier: 0 });
    expect(result.odds).toBeGreaterThan(0);
    expect(result.odds).toBeLessThan(1);
    expect(result.failCosts).toEqual([{ res: "hull", amount: 4 }]);
  });

  it("resolves menu actions to their target phase", () => {
    const result = quote("hub_yard");
    expect(result.menuTarget).toBe(TEST_CONTENT.phases.yard_root);
    expect(result.costs).toEqual([]);
    expect(result.odds).toBeNull();
    expect(quote("hub_mission").menuTarget).toBe(TEST_CONTENT.phases.mission_board);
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
      config: TEST_CONTENT.config,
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
        config: TEST_CONTENT.config,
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
  const item = TEST_CONTENT.yard.exo!;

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
      state: makeState({ flux: 999, modules: [item.name] }),
    });
    expect(quote.available).toBe(false);
    expect(quote.owned).toBe(true);
    expect(quote.status).toBe("owned");
    expect(quote.reason).toBe("already equipped");
    expect(quote.requirements).toEqual([
      { key: "modules", required: item.name, current: [item.name], met: false },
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
  const contract = TEST_CONTENT.missions.supply_delivery!;
  const locked = TEST_CONTENT.missions.vip_escort!;
  const route = TEST_CONTENT.missions.supply_run!;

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
      {
        key: "carriages",
        required: "Passenger Carriage",
        current: ["Conductor's Carriage"],
        met: false,
      },
    ]);
  });

  it("refuses a mission Fuel cannot cover once requirements are met", () => {
    const quote = resolveMissionQuote({
      mission: locked,
      state: makeState({
        fuel: 0,
        rep: 5,
        carriages: ["Conductor's Carriage", "Passenger Carriage"],
      }),
    });
    expect(quote.available).toBe(false);
    expect(quote.status).toBe("short-fuel");
    expect(quote.reason).toBe("short on fuel");
  });

  it("locks a mission missing a required carriage even with enough Reputation", () => {
    const quote = resolveMissionQuote({
      mission: locked,
      state: makeState({ fuel: 10, rep: 5 }),
    });
    expect(quote.available).toBe(false);
    expect(quote.status).toBe("locked");
    expect(quote.reason).toBe("requires Passenger Carriage");
    expect(quote.requirements).toEqual([
      { key: "rep", required: locked.repReq, current: 5, met: true },
      {
        key: "carriages",
        required: "Passenger Carriage",
        current: ["Conductor's Carriage"],
        met: false,
      },
    ]);
  });

  it("offers a carriage-gated mission once the carriage is installed", () => {
    const quote = resolveMissionQuote({
      mission: locked,
      state: makeState({
        fuel: 10,
        rep: 5,
        carriages: ["Conductor's Carriage", "Passenger Carriage"],
      }),
    });
    expect(quote.available).toBe(true);
    expect(quote.status).toBeUndefined();
    expect(quote.requirements.every((requirement) => requirement.met)).toBe(true);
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
      config: TEST_CONTENT.config,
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
        config: TEST_CONTENT.config,
        allowed: true,
      }),
    ).toMatchObject({ available: false, reason: "cannot afford fuel" });
    expect(
      resolveTravelQuote({
        state: makeState({ fuel: 99 }),
        config: TEST_CONTENT.config,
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

  it("prices forge tiers from the current tier and reports maxed", () => {
    const engine = resolveForgeQuote({
      tierKey: "engineTier",
      state: makeState({ flux: 15, fuel: 5 }),
      config: TEST_CONTENT.config,
      allowed: true,
    });
    expect(engine).toMatchObject({
      source: "forge",
      id: "forge_engine",
      costs: [{ res: "flux", amount: TEST_CONTENT.config.FORGE_BASE_FLUX_COST }],
      available: true,
    });
    expect(engine.requirements).toEqual([
      {
        key: "fuel",
        required: TEST_CONTENT.config.TRAVEL_BASE_FUEL_COST + TEST_CONTENT.config.TRAVEL_TIER_MULT,
        current: 5,
        met: true,
      },
    ]);

    const weapon = resolveForgeQuote({
      tierKey: "weaponTier",
      state: makeState({ flux: 15, weaponTier: 1 }),
      config: TEST_CONTENT.config,
      allowed: true,
    });
    expect(weapon.costs[0]?.amount).toBe(2 * TEST_CONTENT.config.FORGE_BASE_FLUX_COST);
    expect(weapon.requirements).toEqual([]);

    expect(
      resolveForgeQuote({
        tierKey: "weaponTier",
        state: makeState({ flux: 999, weaponTier: TEST_CONTENT.config.MAX_TIER }),
        config: TEST_CONTENT.config,
        allowed: true,
      }),
    ).toMatchObject({ available: false, reason: "maxed", costs: [] });
  });
});
