import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { GAME_DATA } from "../src/game/data";
import { DifficultyModule } from "../src/game/difficulty";
import { parseActionDef } from "../src/game/pluginDefs";
import { Registry } from "../src/game/registry";
import type {
  ActionId,
  ActionRule,
  GameAction,
  GameConfig,
  ResourceKey,
  SaveState,
} from "../src/game/types";
import { createInitialState, Voyage } from "../src/game/voyage";
import type { ActionQuote, QuoteSettlement } from "../src/game/actionQuote";

/** Deterministic PRNG so the generated cases and rolls are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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
  for (const node of Object.values(GAME_DATA.nodes)) registry.registerNode(node.id, node);
  for (const [key, item] of Object.entries(GAME_DATA.yard)) registry.registerYardItem(key, item);
  return registry;
}

const REGISTRY = makeRegistry();
const CONDUIT = (() => {
  const conduit = new ConduitDeck({
    runway: GAME_DATA.runway,
    sectorPoolCounts: GAME_DATA.sectorPoolCounts,
    waypointHubInterval: GAME_DATA.config.WAYPOINT_HUB_INTERVAL,
    adjectives: GAME_DATA.procedural.adjectives,
    nouns: GAME_DATA.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  return conduit;
})();

const DIFFICULTY = new DifficultyModule({
  presets: GAME_DATA.difficulties,
  config: GAME_DATA.config,
  baselineSectorPoolCounts: GAME_DATA.sectorPoolCounts,
});

const ACTION_IDS: ActionId[] = [...Object.keys(GAME_DATA.actions), PLUGIN_ACTION.id];

function makeVoyage(overrides: Partial<SaveState>, seed: number): Voyage {
  const initial: SaveState = {
    ...createInitialState(GAME_DATA.config),
    phase: "ENCOUNTER",
    dimId: "hub",
    ...overrides,
  };
  return new Voyage(REGISTRY, GAME_DATA.config, CONDUIT, DIFFICULTY, initial, {
    random: mulberry32(seed),
  });
}

type LegacyResult =
  | { isMenu: true; menuTarget: string }
  | {
      isMenu: false;
      success: boolean;
      logText?: string;
      logClass?: string;
      sound?: "success" | "damage";
    };

/**
 * Legacy reference: the settlement body exactly as Voyage.executeAction ran it
 * before quotes, including the cost and affordability helpers it used. It reads
 * the action and the live state directly, so it is an independent oracle for
 * the quote path - kept only for this proof.
 */
function legacyActualCost(voyage: Voyage, rule: ActionRule): number {
  const raw = rule.amount(voyage.state, GAME_DATA.config, voyage.getDifficultyRules());
  const exoName = REGISTRY.getYardItem("exo")?.name;
  if (rule.res === "hull" && voyage.state.module === exoName) {
    return Math.round(raw * GAME_DATA.config.EXO_DMG_MULT);
  }
  return raw;
}

function legacyCanAfford(voyage: Voyage, act: GameAction): boolean {
  for (const [rKey, rVal] of Object.entries(act.requires ?? {})) {
    const current = voyage.state[rKey as ResourceKey];
    if (typeof current === "number" && typeof rVal === "number" && current < rVal) return false;
    if (typeof rVal === "string" && current !== rVal) return false;
    if (typeof rVal === "number" && typeof current !== "number") return false;
  }
  for (const rule of act.consumes) {
    if (voyage.state[rule.res] < legacyActualCost(voyage, rule)) return false;
  }
  return true;
}

function legacyExecuteAction(actionId: ActionId, voyage: Voyage, config: GameConfig): LegacyResult {
  const act = REGISTRY.getAction(actionId);
  if (!act) return { isMenu: false, success: false };
  if (act.isMenu) return { isMenu: true, menuTarget: act.menuTarget ?? "IDLE" };
  // Guard: reject unknown resources and negative/non-finite amounts.
  const invalid = (msg: string): LegacyResult => {
    return { isMenu: false, success: false, logText: `Action failed: ${msg}` };
  };
  const checkRules = (rules: ActionRule[] | undefined): string | null => {
    if (!rules) return null;
    for (const rule of rules) {
      const cost = legacyActualCost(voyage, rule);
      if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0)
        return `invalid amount for ${rule.res}`;
    }
    return null;
  };
  const bad =
    checkRules(act.consumes) ??
    checkRules(act.produces) ??
    checkRules(act.failConsumes) ??
    (() => {
      for (const [k, v] of Object.entries(act.requires ?? {})) {
        if (!(k in voyage.state)) return `unknown requirement ${k}`;
        if (typeof v === "number" && (!Number.isFinite(v) || v < 0))
          return `invalid amount for ${k}`;
      }
      return null;
    })();
  if (bad) return invalid(`${actionId}: ${bad}`);
  if (!legacyCanAfford(voyage, act)) return { isMenu: false, success: false };

  for (const rule of act.consumes) {
    voyage.state[rule.res] -= legacyActualCost(voyage, rule);
  }

  const roll = voyage.hooks.random?.() ?? 0.5;
  const rules = voyage.getDifficultyRules();
  const success = !act.probability || roll <= act.probability(voyage.state, config, rules);

  let sound: "success" | "damage" | undefined;
  if (success) {
    if (act.produces) {
      for (const rule of act.produces) {
        voyage.state[rule.res] += rule.amount(voyage.state, config, rules);
      }
    }
    sound = "success";
  } else {
    if (act.failConsumes) {
      for (const rule of act.failConsumes) {
        voyage.state[rule.res] -= legacyActualCost(voyage, rule);
      }
    }
    sound = "damage";
  }

  voyage.enforceStateBounds();
  const logText = success ? act.logSuccess : act.logFail;
  return {
    isMenu: false,
    success,
    sound,
    ...(logText === undefined ? {} : { logText }),
    logClass: success ? "log-success" : "log-damage",
  };
}

/** The fields a settlement must preserve: outcome, log, and post-state. */
function observed(result: LegacyResult | QuoteSettlement) {
  if (result.isMenu) return { isMenu: true, menuTarget: result.menuTarget };
  return {
    isMenu: false,
    success: result.success,
    logText: result.logText ?? null,
    logClass: result.logClass ?? null,
  };
}

function resources(voyage: Voyage) {
  const s = voyage.state;
  return {
    hull: s.hull,
    fuel: s.fuel,
    flux: s.flux,
    rep: s.rep,
    energy: s.energy,
    engineTier: s.engineTier,
    weaponTier: s.weaponTier,
    phase: s.phase,
  };
}

const MODULES = ["None", "Exoplating", "Dimensional Map"] as const;
const CREWS = ["None", "Orc Gunner"] as const;
const DIFFICULTIES = ["easy", "normal", "hard"] as const;
const DIMS = ["hub", "hunt", "res", "maze"] as const;

describe("quote settlement differential proof", () => {
  it("settles exactly like the legacy body over thousands of seeded cases", () => {
    const rng = mulberry32(20261213);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
    const cases = 3000;
    for (let index = 0; index < cases; index++) {
      const actionId = pick(ACTION_IDS);
      const overrides: Partial<SaveState> = {
        dimId: pick(DIMS),
        hull: Math.floor(rng() * (GAME_DATA.config.MAX_HULL + 1)),
        fuel: Math.floor(rng() * 41),
        flux: Math.floor(rng() * 41),
        rep: Math.floor(rng() * 6),
        energy: Math.floor(rng() * 6),
        engineTier: Math.floor(rng() * (GAME_DATA.config.MAX_TIER + 1)),
        weaponTier: Math.floor(rng() * (GAME_DATA.config.MAX_TIER + 1)),
        module: pick(MODULES),
        crew: pick(CREWS),
        difficulty: pick(DIFFICULTIES),
      };
      const seed = Math.floor(rng() * 2 ** 31);

      const legacyVoyage = makeVoyage(overrides, seed);
      const legacy = legacyExecuteAction(actionId, legacyVoyage, GAME_DATA.config);

      const quoteVoyage = makeVoyage(overrides, seed);
      const quote: ActionQuote = quoteVoyage.getQuote(actionId);
      const settled = quoteVoyage.settleQuote(quote);

      const where = `case ${index}: ${actionId} seed ${seed}`;
      expect(observed(settled), where).toEqual(observed(legacy));
      expect(resources(quoteVoyage), where).toEqual(resources(legacyVoyage));
    }
  });

  it.each([
    ["hunt_solitary", { energy: 2, weaponTier: 2 }],
    ["hunt_pack", { energy: 2, weaponTier: 2 }],
    ["hunt_deep", { energy: 2, weaponTier: 2 }],
  ] satisfies Array<[ActionId, Partial<SaveState>]>)(
    "%s settles at the quoted odds",
    (actionId, overrides) => {
      const trials = 20_000;
      const voyage = makeVoyage({ hull: 20, ...overrides }, 7);
      const quote = voyage.getQuote(actionId);
      const odds = quote.odds;
      expect(odds).not.toBeNull();
      if (odds === null) throw new Error("expected a probabilistic action");

      const base = structuredClone(voyage.state);
      const rng = mulberry32(99);
      voyage.hooks.random = rng;
      let wins = 0;
      for (let trial = 0; trial < trials; trial++) {
        voyage.state = structuredClone(base);
        const settled = voyage.settleQuote(quote);
        if (!settled.isMenu && settled.success) wins++;
      }

      const observedRate = wins / trials;
      const sigma = Math.sqrt((odds * (1 - odds)) / trials);
      expect(Math.abs(observedRate - odds)).toBeLessThanOrEqual(3 * sigma);
    },
  );
});
