// Player models for the balance harness. A policy only sees legal actions, so
// new actions, nodes and plugins are picked up automatically.
//
// Difficulty bands are modelled as lookahead depth: how many Rift Jumps ahead a
// player plans before committing. Depth 0 is the myopic "easy" player, who only
// values the action in front of them; higher depths model sharper players.
import { GAME_DATA } from "../../src/game/data";
import type { ActionId, SaveState } from "../../src/game/types";
import type { BalanceDriver, LegalAction } from "./harness";
import { mulberry32 } from "./harness";

export interface Policy {
  readonly name: string;
  choose(actions: LegalAction[], driver: BalanceDriver): LegalAction;
}

/** Uniform random choice: the floor, useful to sanity-check the driver. */
export class RandomPolicy implements Policy {
  readonly name = "random";
  private readonly rng: () => number;

  constructor(seed: number) {
    this.rng = mulberry32(seed);
  }

  choose(actions: LegalAction[]): LegalAction {
    const index = Math.min(actions.length - 1, Math.floor(this.rng() * actions.length));
    const action = actions[index];
    if (!action) throw new Error("RandomPolicy received no legal actions");
    return action;
  }
}

/** Per-node action preference for the canonical early-game line. */
const NODE_ACTION_PREFERENCE: Record<string, ActionId[]> = {
  res: ["res_siphon", "res_harvest"],
  hunt: ["hunt_solitary"],
  maze: ["maze_blast"],
  hub: ["hub_quest_easy", "hub_fuel", "hub_rest"],
};

/** In the depot, always head for the exit: yard menus have no other terminal. */
function yardExit(actions: LegalAction[], driver: BalanceDriver): LegalAction | null {
  const phase = driver.phase();
  if (phase !== "YARD_ROOT" && phase !== "YARD_CATEGORY") return null;
  const menuActions = actions.filter((action) => action.kind === "menu");
  const exit = menuActions.find((action) =>
    /leave|back/i.test(driver.menu[action.index]?.label ?? ""),
  );
  return exit ?? menuActions[0] ?? null;
}

export interface ScriptedOptions {
  /** Explore and use hub services. Off keeps hubs out of drift measurements. */
  hubServices?: boolean;
}

/** Per-visit cap so service loops always end. */
const MAX_HUB_SERVICES = 2;

/**
 * The documented early line: survey, then siphon/solitary/blast, jump when out
 * of energy. Deterministic, so it doubles as the analytic drift check.
 */
export class ScriptedPolicy implements Policy {
  readonly name = "scripted";
  private readonly hubServices: boolean;

  constructor(options: ScriptedOptions = {}) {
    this.hubServices = options.hubServices ?? false;
  }

  choose(actions: LegalAction[], driver: BalanceDriver): LegalAction {
    const snap = driver.snapshot();
    const jump = actions.find((action) => action.kind === "jump");

    // At a hub, a few services then leave; unbounded services loop forever.
    if (
      snap.dimId === "hub" &&
      jump &&
      (!this.hubServices || driver.servicesThisHub >= MAX_HUB_SERVICES)
    ) {
      return jump;
    }

    const explore = actions.find((action) => action.kind === "explore");
    if (explore) return explore;

    const menuActions = actions.filter((action) => action.kind === "menu");
    const exit = yardExit(actions, driver);
    if (exit) return exit;
    for (const preferred of NODE_ACTION_PREFERENCE[snap.dimId] ?? []) {
      const match = menuActions.find((action) => driver.menu[action.index]?.actId === preferred);
      if (match) return match;
    }
    // Short on fuel: converting hull is the only refill, and it beats looping
    // through an empty depot.
    const desperate = actions.find((action) => action.kind === "desperate");
    if (desperate) return desperate;
    if (menuActions[0]) return menuActions[0];
    if (jump) return jump;

    const first = actions[0];
    if (!first) throw new Error("ScriptedPolicy received no legal actions");
    return first;
  }
}

// ---- resource valuation ---------------------------------------------------
// Prices come from the Mission Hub itself, so rebalancing data.ts rebalances
// every band's judgement without touching this file.

/** Fuel one Flux buys at the hub's refuel counter (tier 0). */
export function fuelPerFlux(): number {
  const c = GAME_DATA.config;
  return (c.TRAVEL_BASE_FUEL_COST * c.HUB_FUEL_JUMPS_RESTORED) / c.HUB_FUEL_BASE_COST;
}

/** Fuel one Hull point is worth, via repair cost, i.e. hull -> flux -> fuel. */
export function fuelPerHull(): number {
  const c = GAME_DATA.config;
  return (c.HUB_REST_FLUX_COST / c.HUB_REST_HULL_YIELD) * fuelPerFlux();
}

/** Score a resource world in fuel units; dead hull is catastrophic. */
export function scoreResources(hull: number, fuel: number, flux: number): number {
  if (hull <= 0) return -Infinity;
  const risk = hull <= GAME_DATA.config.CRITICAL_HULL_THRESHOLD ? 0.5 : 1;
  return fuel + flux * fuelPerFlux() + hull * fuelPerHull() * risk;
}

// ---- within-node micro-MDP ------------------------------------------------
// Exact enumeration of every action sequence the node's energy budget allows,
// valued with the hub-derived score. The empty sequence ("leave now") competes.

const MAX_SEQUENCES = 4096;
/** Longest action chain the micro-MDP considers; zero-energy actions can cycle. */
const MAX_SEQUENCE_ACTIONS = 4;

interface RuleLike {
  res: string;
  amount: (s: SaveState, c: typeof GAME_DATA.config) => number;
}

interface ActionPlan {
  hull: number;
  fuel: number;
  flux: number;
  energy: number;
}

function applyAbsolute(plan: ActionPlan, res: string, amount: number): void {
  if (res === "hull") plan.hull += amount;
  else if (res === "fuel") plan.fuel += amount;
  else if (res === "flux") plan.flux += amount;
  else if (res === "energy") plan.energy += amount;
}

/** Expected resource change of one action, mirroring voyage.executeAction. */
function expectedDelta(
  driver: BalanceDriver,
  action: GameActionLike,
  plan: ActionPlan,
): ActionPlan {
  const state = driver.snapshot();
  const next = { ...plan };
  // Consumes and failConsumes go through getActualCost, so Exoplating applies.
  for (const rule of action.consumes ?? []) {
    applyAbsolute(next, rule.res, -driver.voyage.getActualCost(rule));
  }
  const p = action.probability
    ? Math.min(1, Math.max(0, action.probability(state, GAME_DATA.config)))
    : 1;
  if (p > 0) {
    for (const rule of action.produces ?? []) {
      applyAbsolute(next, rule.res, p * rule.amount(state, GAME_DATA.config));
    }
  }
  if (p < 1) {
    for (const rule of action.failConsumes ?? []) {
      applyAbsolute(next, rule.res, -(1 - p) * driver.voyage.getActualCost(rule));
    }
  }
  return next;
}

interface GameActionLike {
  consumes?: RuleLike[];
  produces?: RuleLike[];
  failConsumes?: RuleLike[];
  probability?: (s: SaveState, c: typeof GAME_DATA.config) => number;
}

/**
 * Best first action at an encounter: backward induction over the energy budget.
 * Returns null when leaving the node beats every action.
 */
export function bestMicroAction(driver: BalanceDriver): LegalAction | null {
  const snap = driver.snapshot();
  const menuActions = driver
    .legalActions()
    .flatMap((action) => (action.kind === "menu" ? [action] : []));
  const actions = menuActions
    .map((legal) => {
      const entry = driver.menu[legal.index];
      const def = entry?.actId ? driver.registry.getAction(entry.actId) : undefined;
      return def ? { legal, def: def as unknown as GameActionLike } : null;
    })
    .filter(
      (entry): entry is { legal: { kind: "menu"; index: number }; def: GameActionLike } =>
        entry !== null,
    );

  let best: LegalAction | null = null;
  let bestScore = scoreResources(snap.hull, snap.fuel, snap.flux);
  let explored = 0;

  const walk = (plan: ActionPlan, first: LegalAction | null, depth: number): void => {
    // Zero-energy actions (hub services, forge) can cycle, so bound the depth.
    if (explored >= MAX_SEQUENCES || depth >= MAX_SEQUENCE_ACTIONS) return;
    explored += 1;
    const score = scoreResources(plan.hull, plan.fuel, plan.flux);
    if (first && score > bestScore) {
      bestScore = score;
      best = first;
    }
    for (const { legal, def } of actions) {
      const next = expectedDelta(driver, def, plan);
      if (next.energy < 0) continue;
      walk(next, first ?? legal, depth + 1);
    }
  };
  walk({ hull: snap.hull, fuel: snap.fuel, flux: snap.flux, energy: snap.energy }, null, 0);
  return best;
}

// ---- lookahead bands -------------------------------------------------------
// A band searches `depth` jumps ahead by trial, then rolls out the scripted line.
// Trials restore the same checkpoint and RNG state, so every candidate action
// faces identical random draws (common random numbers).

export interface LookaheadOptions {
  /** How many Rift Jumps ahead the player plans. 0 = myopic. */
  depth: number;
  /** Paired trials per candidate action. */
  samples?: number;
  /** Hard cap on rollout steps per trial. */
  rolloutSteps?: number;
}

export interface ActionScore {
  action: LegalAction;
  score: number;
}

const BAND_NAMES = ["easy", "normal", "hard", "expert"] as const;

export class LookaheadPolicy implements Policy {
  readonly name: string;
  private readonly depth: number;
  private readonly samples: number;
  private readonly rolloutSteps: number;
  private readonly base = new ScriptedPolicy({ hubServices: true });

  constructor(options: LookaheadOptions) {
    this.depth = options.depth;
    this.samples = options.samples ?? 1;
    this.rolloutSteps = options.rolloutSteps ?? 200;
    this.name =
      BAND_NAMES[Math.min(options.depth, BAND_NAMES.length - 1)] ?? `depth${options.depth}`;
  }

  choose(actions: LegalAction[], driver: BalanceDriver): LegalAction {
    const micro = actions.find((action) => action.kind === "explore");
    if (micro) return micro; // surveying is always right before acting
    if (actions.length === 1) return actions[0] as LegalAction;
    if (this.depth === 0) return this.myopic(actions, driver);
    return this.scoreActions(actions, driver).reduce((best, entry) =>
      entry.score > best.score ? entry : best,
    ).action;
  }

  /** Paired-trial value of every candidate action; the driver is restored after each. */
  scoreActions(actions: LegalAction[], driver: BalanceDriver): ActionScore[] {
    return actions.map((action) => {
      let total = 0;
      for (let sample = 0; sample < this.samples; sample += 1) {
        const checkpoint = driver.checkpoint();
        // Advance the shared stream so sample n is identical for every action.
        for (let skip = 0; skip < sample; skip += 1) driver.rng.next();
        driver.apply(action);
        total += this.rollout(driver);
        driver.restore(checkpoint);
      }
      return { action, score: total / this.samples };
    });
  }

  /** Myopic band: pick the best immediate within-node action, else jump. */
  private myopic(actions: LegalAction[], driver: BalanceDriver): LegalAction {
    const exit = yardExit(actions, driver);
    if (exit) return exit;
    const jump = actions.find((action) => action.kind === "jump");
    if (driver.snapshot().dimId === "hub" && jump && driver.servicesThisHub >= MAX_HUB_SERVICES) {
      return jump;
    }
    // Short on fuel: converting hull is the only refill, and it beats looping
    // through an empty depot.
    const desperate = actions.find((action) => action.kind === "desperate");
    if (desperate) return desperate;
    const micro = bestMicroAction(driver);
    if (micro) return micro;
    return jump ?? (actions[0] as LegalAction);
  }

  /** Play the scripted line until `depth` jumps pass, scoring progress. */
  private rollout(driver: BalanceDriver): number {
    const startJump = driver.snapshot().jumpCount;
    let steps = 0;
    while (
      !driver.isTerminal() &&
      driver.snapshot().jumpCount < startJump + this.depth &&
      steps < this.rolloutSteps
    ) {
      const actions = driver.legalActions();
      if (actions.length === 0) break;
      driver.apply(this.base.choose(actions, driver));
      steps += 1;
    }
    const snap = driver.snapshot();
    // Progress dominates; resources break ties at equal waypoints.
    const tieBreak = (snap.fuel + snap.hull + snap.flux * 0.5) / 1000;
    return snap.jumpCount + tieBreak;
  }
}
