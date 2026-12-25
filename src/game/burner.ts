// Burner: the out-of-fuel recovery surface. Pure offers and application;
// no DOM, no globals. The Voyage owns the state and calls these functions.
import type { DifficultyRules } from "./difficulty";
import type { DeepReadonly, GameConfig, SaveState, YardItem } from "./types";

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
}

export function isBurnerFeedKind(value: unknown): value is BurnerFeedKind {
  return typeof value === "string" && (BURNER_FEED_KINDS as readonly string[]).includes(value);
}

/** Fuel gained from burning an installed yard part; at least 1. */
function partFuel(cost: number, divisor: number): number {
  return Math.max(1, Math.ceil(cost / divisor));
}

/**
 * Available Burner feeds in fixed order: Hull plating, installed Module,
 * installed Carriage. Crew is never offered.
 */
export function resolveBurnerOffers(ctx: BurnerContext): BurnerOffer[] {
  const { state, config, rules, yard } = ctx;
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
    const installed = state[kind];
    if (installed === "None") continue;
    const item = yard.find((candidate) => candidate.name === installed);
    if (!item) continue;
    offers.push({
      kind,
      itemName: installed,
      hullCost: 0,
      fuel: partFuel(item.cost, config.BURNER_PART_FUEL_DIVISOR),
    });
  }

  return offers;
}

export function applyBurnerOffer(state: SaveState, offer: BurnerOffer): void {
  state.hull -= offer.hullCost;
  if (offer.kind === "module") state.module = "None";
  else if (offer.kind === "carriage") state.carriage = "None";
  state.fuel += offer.fuel;
}
