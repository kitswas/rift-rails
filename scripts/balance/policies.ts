// Player models for the balance harness. A policy only sees legal actions, so
// new actions, nodes and plugins are picked up automatically.
//
// Difficulty bands are modelled as lookahead depth: how many Rift Jumps ahead a
// player plans before committing. Depth 0 is the myopic "easy" player, who only
// values the action in front of them; higher depths model sharper players.
import type { ActionId, GameConfig, YardItem } from "../../src/game/types";
import type { BurnerFeedKind } from "../../src/game/outfitting";
import { yardLookup, planYardInstall } from "../../src/game/outfitting";
import { resolveForgeQuote, resolveTravelQuote } from "../../src/game/actionQuote";
import { RequestDeck } from "../../src/game/requests";
import type { BalanceDriver, LegalAction } from "./harness";
import { mulberry32 } from "./harness";

/** Current jump Fuel price, resolved by the travel quote so no formula is copied. */
function travelFuel(driver: BalanceDriver): number {
  const quote = resolveTravelQuote({
    state: driver.snapshot(),
    config: driver.content.config,
    allowed: true,
  });
  const cost = quote.costs.find((entry) => entry.res === "fuel");
  if (!cost) throw new Error("travel quote has no Fuel cost");
  return cost.amount;
}

/** Next jump's Fuel price, read from the engine Forge quote's advisory requirement. */
function nextTravelFuel(driver: BalanceDriver): number {
  const quote = resolveForgeQuote({
    tierKey: "engineTier",
    state: driver.snapshot(),
    config: driver.content.config,
    allowed: true,
  });
  const required = quote.requirements.find((entry) => entry.key === "fuel")?.required;
  if (typeof required !== "number") throw new Error("engine forge quote has no Fuel requirement");
  return required;
}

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
  hub: ["hub_fuel", "hub_rest"],
};

/** Order in which the Burner prefers feeds: default plating first, or parts first. */
export type BurnOrder = "plating" | "parts";

const BURN_FEED_ORDER: Record<BurnOrder, readonly BurnerFeedKind[]> = {
  plating: ["plating", "module", "carriage"],
  parts: ["module", "carriage", "plating"],
};

/** Burner feed choice in the given order, falling back to any other offered part. */
export function pickBurn(
  actions: LegalAction[],
  order: BurnOrder = "plating",
): LegalAction | undefined {
  for (const feed of BURN_FEED_ORDER[order]) {
    const match = actions.find((action) => action.kind === "burn" && action.feed === feed);
    if (match) return match;
  }
  return actions.find((action) => action.kind === "burn");
}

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
  /** Burner feed preference; defaults to plating first. */
  burnOrder?: BurnOrder;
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
  private readonly burnOrder: BurnOrder;

  constructor(options: ScriptedOptions = {}) {
    this.hubServices = options.hubServices ?? false;
    this.burnOrder = options.burnOrder ?? "plating";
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
    // Short on fuel: feeding the Burner is the only refill, and it beats looping
    // through an empty depot.
    const burn = pickBurn(actions, this.burnOrder);
    if (burn) return burn;
    if (menuActions[0]) return menuActions[0];
    if (jump) return jump;

    const first = actions[0];
    if (!first) throw new Error("ScriptedPolicy received no legal actions");
    return first;
  }
}

/** Hub services per visit before the competent player leaves. */
const COMPETENT_MAX_SERVICES = 4;

/** Rough survival value of each yard item: Hull first, path choice last. */
const YARD_PRIORITY: Record<string, number> = {
  exo: 6,
  green: 5,
  cargo: 4,
  passenger: 3,
  map: 2,
  astro: 1,
};

/**
 * A player who uses the systems the scripted line ignores: hub services,
 * repairs when Hull is low, and Forge upgrades when affordable. Still myopic
 * (one node at a time), so it is a floor for a thinking player, not a ceiling.
 */
export interface CompetentOptions {
  /** Off during per-item A/B, so the tested item is not replaced at the first hub. */
  shop?: boolean;
  /** Burner feed preference; defaults to plating first. */
  burnOrder?: BurnOrder;
}

export class CompetentPolicy implements Policy {
  readonly name = "competent";
  private readonly shop: boolean;
  private readonly burnOrder: BurnOrder;
  private lastForgeWaypoint = -1;

  constructor(options: CompetentOptions = {}) {
    this.shop = options.shop ?? true;
    this.burnOrder = options.burnOrder ?? "plating";
  }

  choose(actions: LegalAction[], driver: BalanceDriver): LegalAction {
    const snap = driver.snapshot();
    const phase = driver.phase();

    if (phase === "YARD_ROOT" || phase === "YARD_CATEGORY") {
      const buy = this.pickYardAction(actions, driver);
      if (buy) return buy;
      const exit = yardExit(actions, driver);
      if (exit) return exit;
    }

    const exit = yardExit(actions, driver);
    if (exit) return exit;

    if (phase === "NAVIGATING") {
      const travelCost = travelFuel(driver);
      const order =
        snap.hull <= driver.content.config.CRITICAL_HULL_THRESHOLD + 20 ||
        snap.fuel < travelCost * 2
          ? ["hub", "res", "hunt", "maze"]
          : ["res", "hunt", "hub", "maze"];
      for (const id of order) {
        const index = snap.navChoices.findIndex((choice) => choice.id === id);
        if (index < 0) continue;
        const vector = actions.find((action) => action.kind === "vector" && action.index === index);
        if (vector) return vector;
      }
      const first = actions[0];
      if (first) return first;
    }

    if (phase === "IDLE") {
      const forge = this.pickForge(actions, driver);
      if (forge) return forge;
    }

    const jump = actions.find((action) => action.kind === "jump");
    const burn = pickBurn(actions, this.burnOrder);
    const explore = actions.find((action) => action.kind === "explore");

    if (phase === "MISSION_BOARD") {
      // Accept the first offered mission; otherwise leave the board.
      const isLeave = (action: LegalAction): boolean =>
        action.kind === "menu" && /leave|back/i.test(driver.menu[action.index]?.label ?? "");
      const mission = actions.find((action) => !isLeave(action));
      const leave = actions.find(isLeave);
      const choice = mission ?? leave ?? actions[0];
      if (choice) return choice;
    }

    if (phase === "ENCOUNTER") {
      const atHub = driver.registry.getNode(snap.dimId)?.isHub === true;
      if (atHub) {
        const yard = actions.find(
          (action) => action.kind === "menu" && driver.menu[action.index]?.actId === "hub_yard",
        );
        if (
          this.shop &&
          yard &&
          driver.servicesThisHub < COMPETENT_MAX_SERVICES &&
          this.yardTarget(driver)
        ) {
          return yard;
        }
        const board = actions.find(
          (action) => action.kind === "menu" && driver.menu[action.index]?.actId === "hub_mission",
        );
        if (board && !snap.mission) return board;
        if (driver.servicesThisHub >= COMPETENT_MAX_SERVICES) {
          const leave = jump ?? burn ?? actions[0];
          if (leave) return leave;
        }
        const service = this.pickHubService(actions, driver);
        if (service) return service;
        const leave = jump ?? burn ?? actions[0];
        if (leave) return leave;
      } else {
        // With the Map, ruins salvage is safe; spend it before risky actions.
        const mapName = driver.registry.getYardItem("map")?.name;
        if (mapName !== undefined && snap.modules.includes(mapName)) {
          const mapFuel = this.findMenu(actions, driver, "maze_map_fuel");
          const mapFlux = this.findMenu(actions, driver, "maze_map_flux");
          const salvage =
            snap.fuel < travelFuel(driver) * 2 ? (mapFuel ?? mapFlux) : (mapFlux ?? mapFuel);
          if (salvage) return salvage;
        }
        // Low Fuel outranks greed: take the best fuel-producing action.
        const fuelAction = this.pickFuelAction(actions, driver);
        if (fuelAction) return fuelAction;
        // Best immediate action, or leave when nothing beats the exit.
        const best = bestMicroAction(driver);
        if (best) return best;
        const leave = jump ?? burn ?? actions[0];
        if (leave) return leave;
      }
    }

    if (explore) return explore;
    if (jump) return jump;
    if (burn) return burn;

    const first = actions[0];
    if (!first) throw new Error("CompetentPolicy received no legal actions");
    return first;
  }

  /** Rest when hurt, then trade, then refuel: survives first, profits second. */
  private pickHubService(actions: LegalAction[], driver: BalanceDriver): LegalAction | undefined {
    const snap = driver.snapshot();
    const travelCost = travelFuel(driver);

    if (
      driver.servicesThisHub === 0 &&
      snap.hull <= driver.content.config.CRITICAL_HULL_THRESHOLD + 20
    ) {
      return this.findMenu(actions, driver, "hub_rest");
    }
    if (snap.fuel < travelCost * 2) {
      const refuel = this.findMenu(actions, driver, "hub_fuel");
      if (refuel) return refuel;
    }
    if (
      driver.servicesThisHub === 0 &&
      snap.hull <= driver.content.config.MAX_HULL - driver.content.config.HUB_REST_HULL_YIELD
    ) {
      const rest = this.findMenu(actions, driver, "hub_rest");
      if (rest) return rest;
    }
    return undefined;
  }

  /** Best affordable, not-yet-owned yard item, ranked by survival value. */
  private yardTarget(driver: BalanceDriver): { key: string; item: YardItem } | undefined {
    const snap = driver.snapshot();
    const owned = new Set([...snap.modules, ...snap.carriages]);
    const lookup = yardLookup(driver.registry.listYardItems());
    return driver.registry
      .listYardKeys()
      .flatMap((key) => {
        const item = driver.registry.getYardItem(key);
        if (!item || item.base === true || item.cost > snap.flux || owned.has(item.name)) {
          return [];
        }
        // Overflow swaps need a picker choice; skip them in the headless model.
        const plan = planYardInstall(
          {
            engineTier: snap.engineTier,
            modules: snap.modules,
            carriages: snap.carriages,
            flux: snap.flux,
          },
          item,
          lookup,
          {},
          driver.voyage.getProtectedCarriages(),
        );
        if (plan.status !== "ready") return [];
        return [{ key, item }];
      })
      .sort((a, b) => (YARD_PRIORITY[b.key] ?? 0) - (YARD_PRIORITY[a.key] ?? 0))[0];
  }

  /** Enter the best affordable item's category, then buy it. */
  private pickYardAction(actions: LegalAction[], driver: BalanceDriver): LegalAction | undefined {
    if (driver.servicesThisHub >= COMPETENT_MAX_SERVICES) return undefined;
    const target = this.yardTarget(driver);
    if (!target) return undefined;

    if (driver.phase() === "YARD_ROOT") {
      return actions.find(
        (action) =>
          action.kind === "menu" &&
          (driver.menu[action.index]?.label ?? "").toLowerCase().includes(target.item.type),
      );
    }
    return actions.find(
      (action) => action.kind === "menu" && driver.menu[action.index]?.yardId === target.key,
    );
  }

  private findMenu(
    actions: LegalAction[],
    driver: BalanceDriver,
    actId: string,
  ): LegalAction | undefined {
    return actions.find(
      (action) => action.kind === "menu" && driver.menu[action.index]?.actId === actId,
    );
  }

  /** When Fuel is tight, any fuel-producing menu action beats a richer one. */
  private pickFuelAction(actions: LegalAction[], driver: BalanceDriver): LegalAction | undefined {
    const snap = driver.snapshot();
    if (snap.fuel >= travelFuel(driver) * 2) return undefined;
    let best: { action: LegalAction; fuel: number } | undefined;
    for (const action of actions) {
      if (action.kind !== "menu") continue;
      const actId = driver.menu[action.index]?.actId;
      if (!actId) continue;
      const quote = driver.voyage.getQuote(actId);
      const fuel = quote.gains
        .filter((gain) => gain.res === "fuel")
        .reduce((sum, gain) => sum + gain.amount, 0);
      if (fuel > (best?.fuel ?? 0)) best = { action, fuel };
    }
    return best?.action;
  }

  /** Weapon first while fights are risky, engine only with a travel buffer. */
  private pickForge(actions: LegalAction[], driver: BalanceDriver): LegalAction | null {
    const snap = driver.snapshot();
    if (this.lastForgeWaypoint === snap.jumpCount) return null;
    // Survival first: never spend the repair or refuel reserve on a Forge tier.
    // Margin scales with max hull so a rescale cannot disable forging outright.
    if (
      snap.hull <=
      driver.content.config.CRITICAL_HULL_THRESHOLD + driver.content.config.MAX_HULL / 5
    )
      return null;
    if (snap.fuel < travelFuel(driver) * 2) return null;
    const weapon = actions.find(
      (action): action is Extract<LegalAction, { kind: "forge" }> =>
        action.kind === "forge" && action.tier === "weaponTier",
    );
    if (weapon) {
      this.lastForgeWaypoint = snap.jumpCount;
      return weapon;
    }
    const engine = actions.find(
      (action): action is Extract<LegalAction, { kind: "forge" }> =>
        action.kind === "forge" && action.tier === "engineTier",
    );
    if (engine && snap.fuel >= nextTravelFuel(driver) * 2) {
      this.lastForgeWaypoint = snap.jumpCount;
      return engine;
    }
    return null;
  }
}

// ---- resource valuation ---------------------------------------------------
// Prices come from the Mission Hub itself, so rebalancing data.ts rebalances
// every band's judgement without touching this file.

/** Fuel one Flux buys at the hub's refuel counter (tier 0). */
function fuelPerFlux(config: GameConfig): number {
  const c = config;
  return (c.TRAVEL_BASE_FUEL_COST * c.HUB_FUEL_JUMPS_RESTORED) / c.HUB_FUEL_BASE_COST;
}

/** Fuel one Hull point is worth, via repair cost, i.e. hull -> flux -> fuel. */
function fuelPerHull(config: GameConfig): number {
  const c = config;
  return (c.HUB_REST_FLUX_COST / c.HUB_REST_HULL_YIELD) * fuelPerFlux(config);
}

/** Score a resource world in fuel units; dead hull is catastrophic. */
export function scoreResources(
  hull: number,
  fuel: number,
  flux: number,
  config: GameConfig,
): number {
  if (hull <= 0) return -Infinity;
  const risk = hull <= config.CRITICAL_HULL_THRESHOLD ? 0.5 : 1;
  return fuel + flux * fuelPerFlux(config) + hull * fuelPerHull(config) * risk;
}

// ---- within-node micro-MDP ------------------------------------------------
// Exact enumeration of every action sequence the node's energy budget allows,
// valued with the hub-derived score. The empty sequence ("leave now") competes.

const MAX_SEQUENCES = 4096;
/** Longest action chain the micro-MDP considers; zero-energy actions can cycle. */
const MAX_SEQUENCE_ACTIONS = 4;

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

/**
 * Best first action at an encounter: backward induction over the energy budget.
 * Returns null when leaving the node beats every action.
 */
function bestMicroAction(driver: BalanceDriver): LegalAction | null {
  const snap = driver.snapshot();
  const menuActions = driver
    .legalActions()
    .flatMap((action) => (action.kind === "menu" ? [action] : []));
  const actions = menuActions.flatMap((legal) => {
    const actId = driver.menu[legal.index]?.actId;
    return actId ? [{ legal, actId }] : [];
  });

  let best: LegalAction | null = null;
  let bestScore = scoreResources(snap.hull, snap.fuel, snap.flux, driver.content.config);
  let explored = 0;

  const walk = (plan: ActionPlan, first: LegalAction | null, depth: number): void => {
    // Zero-energy actions (hub services, forge) can cycle, so bound the depth.
    if (explored >= MAX_SEQUENCES || depth >= MAX_SEQUENCE_ACTIONS) return;
    explored += 1;
    const score = scoreResources(plan.hull, plan.fuel, plan.flux, driver.content.config);
    if (first && score > bestScore) {
      bestScore = score;
      best = first;
    }
    for (const { legal, actId } of actions) {
      const quote = driver.voyage.getQuote(actId);
      const next = { ...plan };
      for (const cost of quote.costs) applyAbsolute(next, cost.res, -cost.amount);
      const p = Math.min(1, Math.max(0, quote.odds ?? 1));
      if (p > 0) {
        for (const gain of quote.gains) applyAbsolute(next, gain.res, p * gain.amount);
      }
      if (p < 1) {
        for (const fail of quote.failCosts) applyAbsolute(next, fail.res, -(1 - p) * fail.amount);
      }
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
  /** Burner feed preference; defaults to plating first. */
  burnOrder?: BurnOrder;
}

export interface ActionScore {
  action: LegalAction;
  score: number;
}

/** Hard cap on rollout steps per trial. */
const LOOKAHEAD_ROLLOUT_STEPS = 200;

const BAND_NAMES = ["easy", "normal", "hard", "expert"] as const;

/** Lookahead depth per band name: easy sees one step, expert three jumps. */
export const BAND_DEPTHS: Record<string, number> = Object.fromEntries(
  BAND_NAMES.map((name, depth) => [name, depth]),
);

export class LookaheadPolicy implements Policy {
  readonly name: string;
  private readonly depth: number;
  private readonly samples: number;
  private readonly burnOrder: BurnOrder;
  private readonly base: ScriptedPolicy;

  constructor(options: LookaheadOptions) {
    this.depth = options.depth;
    this.samples = options.samples ?? 1;
    this.burnOrder = options.burnOrder ?? "plating";
    this.base = new ScriptedPolicy({ hubServices: true, burnOrder: this.burnOrder });
    this.name =
      BAND_NAMES[Math.min(options.depth, BAND_NAMES.length - 1)] ?? `depth${options.depth}`;
  }

  choose(actions: LegalAction[], driver: BalanceDriver): LegalAction {
    const micro = actions.find((action) => action.kind === "explore");
    if (micro) return micro; // surveying is always right before acting
    // Yard menus have no terminal except their exit; scoring them loops.
    const exit = yardExit(actions, driver);
    if (exit) return exit;
    // Menu clicks are free, so without a cap the depot can be entered forever.
    const snap = driver.snapshot();
    if (
      driver.registry.getNode(snap.dimId)?.isHub === true &&
      driver.servicesThisHub >= MAX_HUB_SERVICES
    ) {
      const leave =
        actions.find((action) => action.kind === "jump") ?? pickBurn(actions, this.burnOrder);
      if (leave) return leave;
    }
    if (actions.length === 1) return actions[0] as LegalAction;
    if (this.depth === 0) return this.myopic(actions, driver);
    // Plugin state lives in closures and storage the checkpoint cannot restore,
    // so lookahead trials would not be paired. Fail loudly instead of drifting.
    if (driver.hasPlugins) {
      throw new Error("lookahead policy does not support plugins; use scripted or competent");
    }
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
    // Short on fuel: feeding the Burner is the only refill, and it beats looping
    // through an empty depot.
    const burn = pickBurn(actions, this.burnOrder);
    if (burn) return burn;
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
      steps < LOOKAHEAD_ROLLOUT_STEPS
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

export interface RequestAwareOptions extends LookaheadOptions {
  /**
   * Survival guard: Hull points that must remain after the matching action's
   * worst case (Hull cost + possible fail Hull cost) for the match to be
   * taken. Defaults to the game's own CRITICAL_HULL_THRESHOLD.
   */
  hullReserve?: number;
}

/**
 * Survival-aware request-following player model: same lookahead as its band,
 * but at an open Realm Request it reads the Brief and takes the matching
 * affordable action only when that action's worst-case Hull outcome leaves
 * more than `hullReserve` Hull. A match that risks the critical Hull band (or
 * a request the band already prefers to leave) falls back to the band's own
 * choice, so following requests never trades away survival margin.
 */
export class RequestAwarePolicy implements Policy {
  readonly name = "request";
  private readonly inner: LookaheadPolicy;
  private readonly hullReserve: number | undefined;

  constructor(options: RequestAwareOptions) {
    this.inner = new LookaheadPolicy(options);
    this.hullReserve = options.hullReserve;
  }

  /** Worst-case Hull swing of taking this action now (cost + possible fail). */
  private worstHullLoss(driver: BalanceDriver, actId: ActionId): number {
    const quote = driver.voyage.getQuote(actId);
    const hullOf = (entries: typeof quote.costs): number =>
      entries.filter((entry) => entry.res === "hull").reduce((sum, entry) => sum + entry.amount, 0);
    const cost = hullOf(quote.costs);
    const fail = quote.odds === null ? 0 : hullOf(quote.failCosts);
    return cost + fail;
  }

  choose(actions: LegalAction[], driver: BalanceDriver): LegalAction {
    const snap = driver.snapshot();
    const request = snap.realmRequest?.status === "open" ? snap.realmRequest : null;
    if (request && driver.phase() === "ENCOUNTER") {
      const match = actions.find((action) => {
        if (action.kind !== "menu") return false;
        const actId = driver.menu[action.index]?.actId;
        return actId !== undefined && RequestDeck.judge(request, actId).kind === "match";
      });
      if (match && match.kind === "menu") {
        const actId = driver.menu[match.index]?.actId;
        if (actId !== undefined) {
          const reserve = this.hullReserve ?? driver.content.config.CRITICAL_HULL_THRESHOLD;
          const worst = this.worstHullLoss(driver, actId);
          if (snap.hull - worst > reserve) return match;
          // A match rejected for survival must not be silently re-picked by
          // the band's own choice; keep it out of the fallback pool.
          const remaining = actions.filter((action) => action !== match);
          return this.inner.choose(remaining.length > 0 ? remaining : actions, driver);
        }
      }
    }
    return this.inner.choose(actions, driver);
  }
}
