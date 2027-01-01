// Outfitting: the one home for carriage/module capacity, yard install plans,
// overflow removals and the Burner. Pure functions over state and item lookups;
// no DOM, globals or side effects outside the explicit apply calls.
import type { DifficultyRules } from "./difficulty";
import type { DeepReadonly, GameConfig, SaveState, YardItem } from "./types";

/** One installed item's definition; unknown names count as zero module slots. */
export type OutfitLookup = (name: string) => DeepReadonly<YardItem> | undefined;

/** The protected carriage every voyage starts with; it supplies the base module mount. */
export const BASE_CARRIAGE: DeepReadonly<YardItem> = {
  name: "Conductor's Carriage",
  type: "carriage",
  cost: 0,
  desc: "The starting Carriage. It supplies the base Module mount and cannot be removed or burned.",
  moduleSlots: 1,
  base: true,
};

export const BASE_CARRIAGE_NAME = BASE_CARRIAGE.name;

/** The gear a voyage carries, the slice every capacity rule reads. */
export interface OutfitState {
  engineTier: number;
  modules: readonly string[];
  carriages: readonly string[];
}

/** Carriages the engine tier allows. */
export function maxCarriages(engineTier: number): number {
  return 1 + engineTier;
}

/** Effective module mounts: the sum of every installed carriage's slots. */
export function moduleCapacity(carriages: readonly string[], lookup: OutfitLookup): number {
  let slots = 0;
  for (const name of carriages) slots += lookup(name)?.moduleSlots ?? 0;
  return slots;
}

/** Installed carriages the player may swap out or burn (never the base carriage). */
export function removableCarriages(carriages: readonly string[], lookup: OutfitLookup): string[] {
  return carriages.filter((name) => lookup(name)?.base !== true);
}

export function hasModule(state: Pick<OutfitState, "modules">, name: string): boolean {
  return state.modules.includes(name);
}

export function hasCarriage(state: Pick<OutfitState, "carriages">, name: string): boolean {
  return state.carriages.includes(name);
}

/** Item lookup bound to a registry or a flat yard list. */
export function yardLookup(items: readonly DeepReadonly<YardItem>[]): OutfitLookup {
  return (name) => items.find((item) => item.name === name);
}

export interface OutfitSelection {
  removeCarriages?: readonly string[];
  removeModules?: readonly string[];
}

export interface YardPlan {
  modules: string[];
  carriages: string[];
  removedModules: string[];
  removedCarriages: string[];
  flux: number;
}

export type YardPlanResult =
  | {
      status: "unavailable";
      reason: "owned" | "flux" | "invalid" | "carriage-full" | "carriage-locked";
    }
  | { status: "choose-carriage"; candidates: string[] }
  | { status: "choose-module"; candidates: string[]; removeCount: number }
  | { status: "ready"; plan: YardPlan };

function uniqueSubset(selection: readonly string[], pool: readonly string[]): boolean {
  if (new Set(selection).size !== selection.length) return false;
  return selection.every((name) => pool.includes(name));
}

/**
 * Resolve a yard purchase into a concrete plan. Capacity overflow never
 * silently ejects gear: the result names the choice the player must make, and
 * only a ready plan carries the post-purchase arrays and Flux.
 */
export function planYardInstall(
  state: OutfitState & { flux: number },
  item: DeepReadonly<YardItem>,
  lookup: OutfitLookup,
  selection: OutfitSelection = {},
  protectedCarriages: readonly string[] = [],
): YardPlanResult {
  if (item.base === true || hasModule(state, item.name) || hasCarriage(state, item.name)) {
    return { status: "unavailable", reason: "owned" };
  }
  if (state.flux < item.cost) return { status: "unavailable", reason: "flux" };

  const removeCarriages = selection.removeCarriages ?? [];
  const removeModules = selection.removeModules ?? [];
  let nextModules = [...state.modules];
  let nextCarriages = [...state.carriages];
  const removedModules: string[] = [];
  const removedCarriages: string[] = [];

  if (item.type === "module") {
    if (removeCarriages.length > 0) return { status: "unavailable", reason: "invalid" };
    const capacity = moduleCapacity(nextCarriages, lookup);
    const needed = Math.max(0, nextModules.length - capacity + 1);
    if (needed > 0) {
      if (removeModules.length === 0) {
        return { status: "choose-module", candidates: [...nextModules], removeCount: needed };
      }
      if (!uniqueSubset(removeModules, nextModules)) {
        return { status: "unavailable", reason: "invalid" };
      }
      if (removeModules.length < needed) {
        return {
          status: "choose-module",
          candidates: nextModules.filter((name) => !removeModules.includes(name)),
          removeCount: needed - removeModules.length,
        };
      }
      if (removeModules.length !== needed) {
        return { status: "unavailable", reason: "invalid" };
      }
      removedModules.push(...removeModules);
      nextModules = nextModules.filter((name) => !removeModules.includes(name));
    } else if (removeModules.length > 0) {
      return { status: "unavailable", reason: "invalid" };
    }
    nextModules.push(item.name);
  } else {
    const full = state.carriages.length >= maxCarriages(state.engineTier);
    if (full) {
      const removable = removableCarriages(state.carriages, lookup);
      const candidates = removable.filter((name) => !protectedCarriages.includes(name));
      if (candidates.length === 0) {
        return {
          status: "unavailable",
          reason: removable.length > 0 ? "carriage-locked" : "carriage-full",
        };
      }
      if (removeCarriages.length === 0) {
        return { status: "choose-carriage", candidates };
      }
      const target = removeCarriages[0];
      if (removeCarriages.length !== 1 || target === undefined || !candidates.includes(target)) {
        return {
          status: "unavailable",
          reason:
            target !== undefined &&
            removable.includes(target) &&
            protectedCarriages.includes(target)
              ? "carriage-locked"
              : "invalid",
        };
      }
      removedCarriages.push(target);
      nextCarriages = state.carriages.filter((name) => name !== target);
    } else if (removeCarriages.length > 0) {
      return { status: "unavailable", reason: "invalid" };
    }
    nextCarriages.push(item.name);

    const capacity = moduleCapacity(nextCarriages, lookup);
    const needed = Math.max(0, nextModules.length - capacity);
    if (needed > 0) {
      if (removeModules.length === 0) {
        return { status: "choose-module", candidates: [...nextModules], removeCount: needed };
      }
      if (!uniqueSubset(removeModules, nextModules)) {
        return { status: "unavailable", reason: "invalid" };
      }
      if (removeModules.length < needed) {
        return {
          status: "choose-module",
          candidates: nextModules.filter((name) => !removeModules.includes(name)),
          removeCount: needed - removeModules.length,
        };
      }
      if (removeModules.length !== needed) {
        return { status: "unavailable", reason: "invalid" };
      }
      removedModules.push(...removeModules);
      nextModules = nextModules.filter((name) => !removeModules.includes(name));
    } else if (removeModules.length > 0) {
      return { status: "unavailable", reason: "invalid" };
    }
  }

  return {
    status: "ready",
    plan: {
      modules: nextModules,
      carriages: nextCarriages,
      removedModules,
      removedCarriages,
      flux: state.flux - item.cost,
    },
  };
}

export type ModuleOverflowResult =
  | { status: "unavailable" }
  | { status: "choose-module"; candidates: string[]; removeCount: number }
  | { status: "ready"; modules: string[]; removedModules: string[] };

/**
 * Trim installed modules until they fit the capacity left after losing a
 * carriage. Returns the picker state until enough removals are chosen.
 */
export function planModuleTrim(
  modules: readonly string[],
  remainingCarriages: readonly string[],
  lookup: OutfitLookup,
  removeModules: readonly string[] = [],
): ModuleOverflowResult {
  const capacity = moduleCapacity(remainingCarriages, lookup);
  const needed = Math.max(0, modules.length - capacity);
  if (needed === 0) {
    return removeModules.length > 0
      ? { status: "unavailable" }
      : { status: "ready", modules: [...modules], removedModules: [] };
  }
  if (!uniqueSubset(removeModules, modules)) return { status: "unavailable" };
  if (removeModules.length < needed) {
    return {
      status: "choose-module",
      candidates: modules.filter((name) => !removeModules.includes(name)),
      removeCount: needed - removeModules.length,
    };
  }
  if (removeModules.length !== needed) return { status: "unavailable" };
  return {
    status: "ready",
    modules: modules.filter((name) => !removeModules.includes(name)),
    removedModules: [...removeModules],
  };
}

// ---- Burner ---------------------------------------------------------------

export type BurnerFeedKind = "plating" | "module" | "carriage";

export const BURNER_FEED_KINDS = ["plating", "module", "carriage"] as const;

export interface BurnerOffer {
  kind: BurnerFeedKind;
  itemName: string | null;
  hullCost: number;
  fuel: number;
}

export interface BurnerContext {
  state: SaveState;
  config: GameConfig;
  rules: DifficultyRules;
  yard: readonly DeepReadonly<YardItem>[];
  /** Carriages an active mission reserves; never offered or burnable. */
  protectedCarriages?: readonly string[];
}

export function isBurnerFeedKind(value: unknown): value is BurnerFeedKind {
  return typeof value === "string" && (BURNER_FEED_KINDS as readonly string[]).includes(value);
}

/** Fuel gained from burning an installed yard part; at least 1. */
function partFuel(cost: number, divisor: number): number {
  return Math.max(1, Math.ceil(cost / divisor));
}

/**
 * Available Burner feeds in fixed order: Hull plating, then every installed
 * Module, then every installed Carriage, each in installed order.
 */
export function resolveBurnerOffers(ctx: BurnerContext): BurnerOffer[] {
  const { state, config, rules, yard } = ctx;
  const protectedCarriages = ctx.protectedCarriages ?? [];
  const offers: BurnerOffer[] = [];

  // Plating must leave Hull above its cost: the Burner never takes the last plates.
  const hullCost = Math.max(1, config.BURNER_PLATING_HULL_COST + rules.burnerHullCostDelta);
  if (state.hull > hullCost) {
    offers.push({
      kind: "plating",
      itemName: null,
      hullCost,
      fuel: config.BURNER_PLATING_FUEL,
    });
  }

  for (const kind of ["module", "carriage"] as const) {
    for (const installed of state[kind === "module" ? "modules" : "carriages"]) {
      const item = yard.find((candidate) => candidate.name === installed);
      if (!item || item.base === true) continue;
      if (kind === "carriage" && protectedCarriages.includes(installed)) continue;
      offers.push({
        kind,
        itemName: installed,
        hullCost: 0,
        fuel: partFuel(item.cost, config.BURNER_PART_FUEL_DIVISOR),
      });
    }
  }

  return offers;
}

export type BurnerApplyResult =
  | { status: "unavailable" }
  | { status: "choose-module"; candidates: string[]; removeCount: number }
  | { status: "ready"; removedModules: string[] };

/**
 * Apply one offer. A burned carriage that would orphan modules returns the
 * module picker instead of mutating until the removals are chosen.
 */
export function applyBurnerOffer(
  state: SaveState,
  offer: BurnerOffer,
  yard: readonly DeepReadonly<YardItem>[],
  selection: { removeModules?: readonly string[]; protectedCarriages?: readonly string[] } = {},
): BurnerApplyResult {
  const removeModules = selection.removeModules ?? [];
  const protectedCarriages = selection.protectedCarriages ?? [];
  if (offer.kind === "plating") {
    if (state.hull <= offer.hullCost || removeModules.length > 0) {
      return { status: "unavailable" };
    }
    state.hull -= offer.hullCost;
    state.fuel += offer.fuel;
    return { status: "ready", removedModules: [] };
  }

  if (offer.itemName === null) return { status: "unavailable" };
  if (offer.kind === "module") {
    if (!hasModule(state, offer.itemName) || removeModules.length > 0) {
      return { status: "unavailable" };
    }
    state.modules = state.modules.filter((name) => name !== offer.itemName);
    state.fuel += offer.fuel;
    return { status: "ready", removedModules: [] };
  }

  if (!hasCarriage(state, offer.itemName)) return { status: "unavailable" };
  if (yardLookup(yard)(offer.itemName)?.base === true) return { status: "unavailable" };
  if (protectedCarriages.includes(offer.itemName)) return { status: "unavailable" };
  const remainingCarriages = state.carriages.filter((name) => name !== offer.itemName);
  const trim = planModuleTrim(state.modules, remainingCarriages, yardLookup(yard), removeModules);
  if (trim.status !== "ready") return trim;
  state.carriages = remainingCarriages;
  state.modules = trim.modules;
  state.fuel += offer.fuel;
  return { status: "ready", removedModules: trim.removedModules };
}
