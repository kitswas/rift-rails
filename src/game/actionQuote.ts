// Action quotes: the single, pure resolution of what an action offers before
// it is taken. Every number comes from the pre-action state snapshot; nothing
// here mutates state, draws randomness, touches the DOM or reads global content.
import type { DifficultyRules } from "./difficulty";
import { BASE_CARRIAGE_NAME, maxCarriages } from "./outfitting";
import { RequestDeck } from "./requests";
import type { Fit } from "./requests";
import type { Registry } from "./registry";
import type {
  ActionId,
  ActionRule,
  DeepReadonly,
  GameAction,
  GameConfig,
  MissionDefinition,
  NumericResource,
  Phase,
  ResourceKey,
  SaveState,
  TierKey,
  YardItem,
} from "./types";

/** Surface that offers a quote. Closed set: every quote has exactly one home. */
export type ActionQuoteSource = "encounter" | "yard" | "mission" | "forge" | "travel" | "survey";

export interface QuoteAmount {
  res: NumericResource;
  amount: number;
}

export interface QuoteRequirement {
  key: ResourceKey;
  required: number | string;
  current: SaveState[ResourceKey];
  met: boolean;
}

/** Shop-surface state a quote reports; the UI owns every label. */
export type QuoteStatus =
  | "locked"
  | "short-fuel"
  | "route-active"
  | "owned"
  | "carriage-full"
  | "carriage-locked";

/**
 * A fully resolved action offering. `odds` is the exact probability (null when
 * the action cannot fail); `available` is the affordability gate the UI shows.
 */
export interface ActionQuote {
  source: ActionQuoteSource;
  id: ActionId;
  label: string;
  uiClass?: string;
  menuTarget?: Phase;
  requirements: QuoteRequirement[];
  costs: QuoteAmount[];
  gains: QuoteAmount[];
  failCosts: QuoteAmount[];
  odds: number | null;
  available: boolean;
  /** Encounter fit against the state's open Realm Request; omitted when none. */
  fit?: Fit;
  reason?: string;
  invalid?: string;
  /** Shop surfaces: the entry is already owned or equipped. */
  owned?: boolean;
  /** Shop surfaces: short state token the UI labels. */
  status?: QuoteStatus;
  /** Shop surfaces: definition description shown under the name. */
  desc?: string;
  /** Mission routes: fixed stop count; 0 is an instant contract. */
  steps?: number;
  /** Depot entries: the equipment slot (resource key) the item fills. */
  category?: string;
}

export interface ActionQuoteContext {
  actionId: ActionId;
  state: SaveState;
  config: GameConfig;
  rules: DifficultyRules;
  registry: Registry;
}

/** Outcome of settling a quote: menu navigation or a resolved action. */
export type QuoteSettlement =
  | { isMenu: true; menuTarget: Phase }
  | {
      isMenu: false;
      success: boolean;
      logText?: string;
      logClass?: string;
      sound?: "success" | "damage";
    };

/** Hull damage is the only amount Exoplating reduces. */
function mitigate(
  res: NumericResource,
  amount: number,
  state: SaveState,
  config: GameConfig,
  exoName: string | undefined,
): number {
  if (res === "hull" && exoName !== undefined && state.modules.includes(exoName)) {
    return Math.round(amount * config.EXO_DMG_MULT);
  }
  return amount;
}

/** First rule defect in execution order, exactly as settlement rejects it. */
function findInvalid(
  action: DeepReadonly<GameAction>,
  state: SaveState,
  config: GameConfig,
  rules: DifficultyRules,
  exoName: string | undefined,
): string | null {
  const checkRules = (list: readonly ActionRule[] | undefined): string | null => {
    if (!list) return null;
    for (const rule of list) {
      const amount = mitigate(rule.res, rule.amount(state, config, rules), state, config, exoName);
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
        return `invalid amount for ${rule.res}`;
      }
    }
    return null;
  };
  const bad =
    checkRules(action.consumes) ??
    checkRules(action.produces) ??
    checkRules(action.failConsumes) ??
    (() => {
      for (const [key, required] of Object.entries(action.requires ?? {})) {
        if (!(key in state)) return `unknown requirement ${key}`;
        if (typeof required === "number" && (!Number.isFinite(required) || required < 0)) {
          return `invalid amount for ${key}`;
        }
      }
      return null;
    })();
  return bad;
}

/**
 * Resolve one action against a state snapshot. Pure: same inputs, same quote.
 * Registry actions are encounter offerings; the other sources quote the
 * non-action surfaces (yard, mission board, forge, travel, survey).
 */
export function resolveActionQuote(ctx: ActionQuoteContext): ActionQuote {
  const { actionId, state, config, rules, registry } = ctx;
  const action = registry.getAction(actionId);
  if (!action) {
    return {
      source: "encounter",
      id: actionId,
      label: actionId,
      requirements: [],
      costs: [],
      gains: [],
      failCosts: [],
      odds: null,
      available: false,
      ...(state.realmRequest ? { fit: RequestDeck.judge(state.realmRequest, actionId) } : {}),
      reason: "unknown action",
    };
  }

  const exoName = registry.getYardItem("exo")?.name;
  const requirements: QuoteRequirement[] = Object.entries(action.requires ?? {}).map(
    ([key, required]) => {
      const current = state[key as ResourceKey];
      const met =
        typeof required === "number"
          ? typeof current === "number" && current >= required
          : Array.isArray(current)
            ? typeof required === "string" && (current as readonly unknown[]).includes(required)
            : current === required;
      return { key: key as ResourceKey, required, current, met };
    },
  );
  const costs: QuoteAmount[] = action.consumes.map((rule) => ({
    res: rule.res,
    amount: mitigate(rule.res, rule.amount(state, config, rules), state, config, exoName),
  }));
  const gains: QuoteAmount[] = (action.produces ?? []).map((rule) => ({
    res: rule.res,
    amount: rule.amount(state, config, rules),
  }));
  const failCosts: QuoteAmount[] = (action.failConsumes ?? []).map((rule) => ({
    res: rule.res,
    amount: mitigate(rule.res, rule.amount(state, config, rules), state, config, exoName),
  }));
  const odds = action.probability ? action.probability(state, config, rules) : null;
  const invalid = findInvalid(action, state, config, rules, exoName) ?? undefined;

  const unmet = requirements.find((requirement) => !requirement.met);
  const unaffordable = costs.find((cost) => {
    const current = state[cost.res];
    return typeof current !== "number" || current < cost.amount;
  });
  const available = !invalid && !unmet && !unaffordable;

  let reason: string | undefined;
  if (invalid) reason = "invalid action";
  else if (unmet) reason = `requires ${unmet.key}`;
  else if (unaffordable) reason = `cannot afford ${unaffordable.res}`;

  return {
    source: "encounter",
    id: actionId,
    label: action.label,
    ...(action.uiClass === undefined ? {} : { uiClass: action.uiClass }),
    ...(action.isMenu === true ? { menuTarget: action.menuTarget ?? "IDLE" } : {}),
    requirements,
    costs,
    gains,
    failCosts,
    odds,
    available,
    ...(state.realmRequest ? { fit: RequestDeck.judge(state.realmRequest, actionId) } : {}),
    ...(reason === undefined ? {} : { reason }),
    ...(invalid === undefined ? {} : { invalid }),
  };
}

export interface YardQuoteContext {
  itemKey: string;
  item: DeepReadonly<YardItem>;
  state: SaveState;
  /** Carriages an active mission reserves; never offered for replacement. */
  protectedCarriages?: readonly string[];
}

/**
 * Resolve a depot item. Owned equipment is unavailable even when Flux could
 * pay for a rebuy, so the quote and the purchase agree on ownership.
 */
export function resolveYardQuote(ctx: YardQuoteContext): ActionQuote {
  const { itemKey, item, state } = ctx;
  const installed = item.type === "module" ? state.modules : state.carriages;
  const owned = item.base === true || installed.includes(item.name);
  const affordable = state.flux >= item.cost;
  const protectedCarriages = ctx.protectedCarriages ?? [];
  const removable = state.carriages.filter(
    (name) => name !== BASE_CARRIAGE_NAME && !protectedCarriages.includes(name),
  );
  const carriageFull =
    item.type === "carriage" &&
    state.carriages.length >= maxCarriages(state.engineTier) &&
    removable.length === 0;
  const lockedCarriage =
    carriageFull &&
    state.carriages.some(
      (name) => name !== BASE_CARRIAGE_NAME && protectedCarriages.includes(name),
    );
  const blocked = carriageFull && !owned;
  const status: QuoteStatus | undefined = owned
    ? "owned"
    : blocked
      ? lockedCarriage
        ? "carriage-locked"
        : "carriage-full"
      : undefined;
  return {
    source: "yard",
    id: itemKey,
    label: item.name,
    requirements: [
      {
        key: item.type === "module" ? "modules" : "carriages",
        required: item.name,
        current: installed,
        met: !owned,
      },
    ],
    costs: [{ res: "flux", amount: item.cost }],
    gains: [],
    failCosts: [],
    odds: null,
    available: !owned && affordable && !blocked,
    desc: item.desc,
    category: item.type,
    owned,
    ...(status === undefined ? {} : { status }),
    ...(owned
      ? { reason: "already equipped" }
      : !affordable
        ? { reason: "cannot afford flux" }
        : blocked
          ? {
              reason: lockedCarriage ? "carriages locked by active mission" : "carriage slots full",
            }
          : {}),
  };
}

export interface MissionQuoteContext {
  mission: DeepReadonly<MissionDefinition>;
  state: SaveState;
}

/** Resolve a mission-board offering from the same snapshot the UI renders. */
export function resolveMissionQuote(ctx: MissionQuoteContext): ActionQuote {
  const { mission, state } = ctx;
  const requiredCarriages = mission.requiresCarriages ?? [];
  const missingCarriages = requiredCarriages.filter((name) => !state.carriages.includes(name));
  const repLocked = mission.repReq > state.rep;
  const locked = repLocked || missingCarriages.length > 0;
  const short = mission.costFuel > state.fuel;
  const routeBusy = mission.steps.length > 0 && state.mission !== null;
  const status: QuoteStatus | undefined = locked
    ? "locked"
    : short
      ? "short-fuel"
      : routeBusy
        ? "route-active"
        : undefined;
  const requirements: QuoteRequirement[] = [];
  if (mission.repReq > 0) {
    requirements.push({
      key: "rep",
      required: mission.repReq,
      current: state.rep,
      met: !repLocked,
    });
  }
  for (const name of requiredCarriages) {
    requirements.push({
      key: "carriages",
      required: name,
      current: state.carriages,
      met: state.carriages.includes(name),
    });
  }
  const lockReason = repLocked ? "locked" : `requires ${missingCarriages.join(", ")}`;
  return {
    source: "mission",
    id: mission.id,
    label: mission.label,
    requirements,
    costs: mission.costFuel > 0 ? [{ res: "fuel", amount: mission.costFuel }] : [],
    gains: [
      { res: "flux", amount: mission.rewardFlux },
      { res: "rep", amount: mission.rewardRep },
    ],
    failCosts: [],
    odds: null,
    available: !locked && !short && !routeBusy,
    desc: mission.desc,
    steps: mission.steps.length,
    ...(status === undefined ? {} : { status }),
    ...(locked
      ? { reason: lockReason }
      : short
        ? { reason: "short on fuel" }
        : routeBusy
          ? { reason: "route active" }
          : {}),
  };
}

export interface TravelQuoteContext {
  state: SaveState;
  config: GameConfig;
  /** Phase permission for the control; folded into availability. */
  allowed: boolean;
}

/** The Rift Jump control: one Fuel cost, no roll. */
export function resolveTravelQuote(ctx: TravelQuoteContext): ActionQuote {
  const { state, config, allowed } = ctx;
  const cost = config.TRAVEL_BASE_FUEL_COST + state.engineTier * config.TRAVEL_TIER_MULT;
  const affordable = state.fuel >= cost;
  return {
    source: "travel",
    id: "travel",
    label: "Rift Jump",
    requirements: [],
    costs: [{ res: "fuel", amount: cost }],
    gains: [],
    failCosts: [],
    odds: null,
    available: allowed && affordable,
    ...(allowed && affordable ? {} : { reason: affordable ? "not allowed" : "cannot afford fuel" }),
  };
}

export interface SurveyQuoteContext {
  state: SaveState;
  exploreCost: number;
  allowed: boolean;
}

/** The Survey control for the current Realm. */
export function resolveSurveyQuote(ctx: SurveyQuoteContext): ActionQuote {
  const { state, exploreCost, allowed } = ctx;
  const affordable = state.energy >= exploreCost;
  return {
    source: "survey",
    id: "survey",
    label: "Survey",
    requirements: [],
    costs: [{ res: "energy", amount: exploreCost }],
    gains: [],
    failCosts: [],
    odds: null,
    available: allowed && affordable,
    ...(allowed && affordable
      ? {}
      : { reason: affordable ? "not allowed" : "cannot afford energy" }),
  };
}

export interface ForgeQuoteContext {
  tierKey: TierKey;
  state: SaveState;
  config: GameConfig;
  allowed: boolean;
}

/**
 * The Forge control for one tier. The Engine quote carries the next jump's
 * Fuel cost as an advisory requirement so the UI can warn without re-deriving
 * the travel formula.
 */
export function resolveForgeQuote(ctx: ForgeQuoteContext): ActionQuote {
  const { tierKey, state, config, allowed } = ctx;
  const tier = state[tierKey];
  const maxed = tier >= config.MAX_TIER;
  const cost = (tier + 1) * config.FORGE_BASE_FLUX_COST;
  const affordable = state.flux >= cost;
  const isEngine = tierKey === "engineTier";
  const nextJumpCost = config.TRAVEL_BASE_FUEL_COST + (tier + 1) * config.TRAVEL_TIER_MULT;
  return {
    source: "forge",
    id: isEngine ? "forge_engine" : "forge_weapon",
    label: isEngine ? "Forge Engine" : "Forge Weapon",
    requirements: isEngine
      ? [
          {
            key: "fuel",
            required: nextJumpCost,
            current: state.fuel,
            met: state.fuel >= nextJumpCost,
          },
        ]
      : [],
    costs: maxed ? [] : [{ res: "flux", amount: cost }],
    gains: [],
    failCosts: [],
    odds: null,
    available: allowed && !maxed && affordable,
    ...(maxed
      ? { reason: "maxed" }
      : !affordable
        ? { reason: "cannot afford flux" }
        : allowed
          ? {}
          : { reason: "not allowed" }),
  };
}
