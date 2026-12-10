import type { ConduitDeck } from "./conduit";
import type { Registry } from "./registry";
import type {
  ActionId,
  DifficultyPreset,
  GameAction,
  GameConfig,
  MissionDefinition,
  NumericResource,
  Phase,
  ResourceKey,
  SaveState,
  SerializedVoyage,
  TierKey,
  Trajectory,
} from "./types";
import { isOwnedBy } from "./pluginKey";
import { ADJUSTABLE_RESOURCES } from "./resources";
import { restoreVoyageSave, serializeVoyage } from "./voyageSave";

const HUB_ID = "hub";
const HUB_NAME = "Scrapyard Outpost";

function cloneState(state: SaveState): SaveState {
  return structuredClone(state);
}

function finiteNum(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Hull is stored in points; player-facing readouts speak in percent of max hull. */
export function hullPercent(hull: number, maxHull: number): number {
  return Math.round((hull / maxHull) * 100);
}

export function createInitialState(config: GameConfig): SaveState {
  return {
    phase: "START",
    jumpCount: 1,
    sectorBag: [],
    mission: null,
    completedMissions: [],
    hull: config.MAX_HULL,
    fuel: config.START_FUEL,
    flux: 0,
    rep: 0,
    energy: config.START_ENERGY,
    engineTier: 0,
    weaponTier: 0,
    module: "None",
    carriage: "None",
    crew: "None",
    dimId: HUB_ID,
    dimName: HUB_NAME,
    targetDimId: null,
    targetDimName: null,
    navChoices: [],
    yardCat: null,
    seenCutscenes: [],
    storyProgress: {},
    isSurveyed: false,
    pluginState: {},
    difficulty: "normal",
    depthStakeMult: 1,
  };
}

export interface VoyageHooks {
  onTransition?: (phase: Phase) => void;
  onSound?: (kind: "success" | "damage") => void;
  onSave?: () => void;
  onMission?: (mission: { id: string; label: string }) => void;
  onMissionComplete?: (mission: {
    id: string;
    label: string;
    rewardFlux: number;
    rewardRep: number;
  }) => void;
  random?: () => number;
}

export type ExecuteActionResult =
  | {
      isMenu: false;
      success: boolean;
      logText?: string;
      logClass?: string;
      sound?: "success" | "damage";
    }
  | { isMenu: true; menuTarget: Phase };

/** Pure voyage core. Registry + config injected. */
export class Voyage {
  state: SaveState;
  hooks: VoyageHooks;
  private readonly registry: Registry;
  private readonly config: GameConfig;
  private readonly conduit: ConduitDeck;

  constructor(
    registry: Registry,
    config: GameConfig,
    conduit: ConduitDeck,
    initial?: SaveState,
    hooks: VoyageHooks = {},
  ) {
    this.registry = registry;
    this.config = config;
    this.conduit = conduit;
    this.state = cloneState(initial ?? createInitialState(config));
    this.state.storyProgress ??= {};
    this.state.completedMissions ??= [];
    this.hooks = hooks;
  }

  getSnapshot(): SaveState {
    return { ...this.state };
  }

  getPhase(): Phase {
    return this.state.phase;
  }

  setPhase(phase: Phase): void {
    this.state.phase = phase;
    this.hooks.onTransition?.(phase);
  }

  /**
   * Reset navigation after a plugin owning the current Realm is removed.
   * Returns whether this plugin owned the current Realm.
   */
  evictPlugin(pluginId: string): boolean {
    if (this.state.mission?.steps.some((step) => isOwnedBy(step, pluginId))) {
      this.state.mission = null;
    }
    if (!isOwnedBy(this.state.dimId, pluginId)) return false;
    this.state.dimId = HUB_ID;
    this.state.dimName = HUB_NAME;
    this.state.isSurveyed = false;
    this.state.targetDimId = null;
    this.state.targetDimName = null;
    this.state.navChoices = [];
    return true;
  }

  getMaxEnergy(): number {
    return this.config.START_ENERGY + this.state.engineTier;
  }

  getMaxHull(): number {
    return this.config.MAX_HULL;
  }

  getTravelCost(): number {
    return this.config.TRAVEL_BASE_FUEL_COST + this.state.engineTier * this.config.TRAVEL_TIER_MULT;
  }

  getNextTierTravelCost(): number {
    return (
      this.config.TRAVEL_BASE_FUEL_COST + (this.state.engineTier + 1) * this.config.TRAVEL_TIER_MULT
    );
  }

  getForgeCost(tier: number): number {
    return (tier + 1) * this.config.FORGE_BASE_FLUX_COST;
  }

  private exoName(): string | undefined {
    return this.registry.getYardItem("exo")?.name;
  }

  applyMitigation(resourceKey: ResourceKey, rawAmount: number): number {
    if (resourceKey === "hull" && this.state.module === this.exoName()) {
      return Math.round(rawAmount * this.config.EXO_DMG_MULT);
    }
    return rawAmount;
  }

  /** Chapters survived: every Hub interval raises the stakes. */
  getDepthBand(): number {
    return Math.max(0, Math.floor((this.state.jumpCount - 1) / this.config.WAYPOINT_HUB_INTERVAL));
  }

  getDepthStake(): number {
    return 1 + this.getDepthBand() * this.config.DEPTH_STAKE_STEP * this.state.depthStakeMult;
  }

  getDepthReward(): number {
    return 1 + this.getDepthBand() * this.config.DEPTH_REWARD_STEP;
  }

  private inHub(): boolean {
    return this.registry.getNode(this.state.dimId)?.isHub === true;
  }

  getActualCost(rule: {
    res: NumericResource;
    amount: (s: SaveState, c: GameConfig) => number;
  }): number {
    const cost = this.applyMitigation(rule.res, rule.amount(this.state, this.config));
    // Deeper rails hurt more; Mission Hubs stay safe.
    if (rule.res !== "hull" || this.inHub()) return cost;
    return Math.round(cost * this.getDepthStake());
  }

  /** Reward side of the same band: deeper Realms pay for their risk. */
  getActualYield(rule: {
    res: NumericResource;
    amount: (s: SaveState, c: GameConfig) => number;
  }): number {
    const yieldAmount = rule.amount(this.state, this.config);
    if (this.inHub() || (rule.res !== "fuel" && rule.res !== "flux")) return yieldAmount;
    return Math.floor(yieldAmount * this.getDepthReward());
  }

  private node(): { exploreCost: number; actions: ActionId[] } {
    const n = this.registry.getNode(this.state.dimId);
    return { exploreCost: n?.exploreCost ?? 1, actions: n?.actions ?? [] };
  }

  canAffordAction(act: GameAction): boolean {
    for (const [rKey, rVal] of Object.entries(act.requires ?? {})) {
      const key = rKey as ResourceKey;
      const current = (this.state as unknown as Record<string, unknown>)[key];
      if (typeof current === "number" && typeof rVal === "number" && current < rVal) return false;
      if (typeof rVal === "string" && current !== rVal) return false;
      if (typeof rVal === "number" && typeof current !== "number") return false;
    }
    for (const rule of act.consumes) {
      const cur = (this.state as unknown as Record<string, number>)[rule.res] ?? 0;
      if (cur < this.getActualCost(rule)) return false;
    }
    return true;
  }

  canSurvive(): boolean {
    if (this.state.hull <= this.config.DEATH_HULL_THRESHOLD) return false;
    if (this.state.fuel >= this.getTravelCost()) return true;
    if (this.state.hull > this.config.DESPERATE_HULL_COST) return true;

    const node = this.node();
    if (this.state.phase === "IDLE" && this.state.energy >= node.exploreCost) return true;

    // Yard phases exit into ENCOUNTER; survival there is the encounter's affordability check.
    if (
      this.state.phase === "ENCOUNTER" ||
      this.state.phase === "YARD_ROOT" ||
      this.state.phase === "YARD_CATEGORY"
    ) {
      return node.actions.some((actId) => {
        const act = this.registry.getAction(actId);
        return act !== undefined && !act.isMenu && this.canAffordAction(act);
      });
    }
    return false;
  }

  evaluateSurvival(): Phase | null {
    if (this.state.phase === "DIALOGUE") return null;
    if (this.state.hull <= this.config.DEATH_HULL_THRESHOLD) return "DEAD";
    if (!this.canSurvive()) return "STRANDED";
    return null;
  }

  enforceStateBounds(): void {
    const s = this.state;
    const maxHull = this.config.MAX_HULL;
    // Every player-facing resource is a whole number: no fractions in the HUD,
    // the wreck screen or the save. Floor at the single state choke point.
    s.hull = clampNum(Math.floor(finiteNum(s.hull, maxHull)), 0, maxHull);
    s.fuel = clampNum(Math.floor(finiteNum(s.fuel, 0)), 0, Number.MAX_SAFE_INTEGER);
    s.flux = clampNum(Math.floor(finiteNum(s.flux, 0)), 0, Number.MAX_SAFE_INTEGER);
    s.rep = clampNum(Math.floor(finiteNum(s.rep, 0)), 0, Number.MAX_SAFE_INTEGER);
    s.engineTier = clampNum(Math.floor(finiteNum(s.engineTier, 0)), 0, this.config.MAX_TIER);
    s.weaponTier = clampNum(Math.floor(finiteNum(s.weaponTier, 0)), 0, this.config.MAX_TIER);
    s.energy = clampNum(Math.floor(finiteNum(s.energy, 0)), 0, this.getMaxEnergy());
    s.jumpCount = clampNum(Math.floor(finiteNum(s.jumpCount, 1)), 1, Number.MAX_SAFE_INTEGER);
  }

  assertInvariants(): string[] {
    const breaches: string[] = [];
    if (this.state.hull > this.config.MAX_HULL) breaches.push("Hull > Max");
    if (this.state.hull < 0 || this.state.energy < 0 || this.state.fuel < 0 || this.state.flux < 0)
      breaches.push("Resource dropped below 0");
    return breaches;
  }

  exploreNode(): boolean {
    const node = this.node();
    if (this.state.energy < node.exploreCost) return false;
    this.state.energy -= node.exploreCost;
    this.state.isSurveyed = true;
    this.enforceStateBounds();
    return true;
  }

  private addRes(res: string, delta: number): void {
    const rec = this.state as unknown as Record<string, number>;
    rec[res] = (rec[res] ?? 0) + delta;
  }

  executeAction(actId: ActionId): ExecuteActionResult {
    const act = this.registry.getAction(actId);
    if (!act) return { isMenu: false, success: false };
    if (act.isMenu) return { isMenu: true, menuTarget: act.menuTarget ?? "IDLE" };
    // Guard: reject unknown resources and negative/non-finite amounts.
    const invalid = (msg: string): ExecuteActionResult => {
      // eslint-disable-next-line no-console
      console.error(`[voyage] executeAction rejected: ${msg}`);
      return { isMenu: false, success: false, logText: `Action failed: ${msg}` };
    };
    const checkRules = (rules: { res: string; amount: unknown }[] | undefined): string | null => {
      if (!rules) return null;
      for (const rule of rules) {
        if (!ADJUSTABLE_RESOURCES.has(rule.res)) return `unknown resource ${rule.res}`;
        const cost = this.getActualCost(rule as Parameters<Voyage["getActualCost"]>[0]);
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
        // Requires gate on any persisted state field (weaponTier, module, ...),
        // not only the resources a plugin may adjust.
        const state = this.state as unknown as Record<string, unknown>;
        for (const [k, v] of Object.entries(act.requires ?? {})) {
          if (!(k in state)) return `unknown requirement ${k}`;
          if (typeof v === "number" && (!Number.isFinite(v) || v < 0))
            return `invalid amount for ${k}`;
        }
        return null;
      })();
    if (bad) return invalid(`${actId}: ${bad}`);
    if (!this.canAffordAction(act)) return { isMenu: false, success: false };

    for (const rule of act.consumes) {
      this.addRes(rule.res, -this.getActualCost(rule));
    }

    const roll = this.hooks.random?.() ?? 0.5;
    const success = !act.probability || roll <= act.probability(this.state, this.config);

    let sound: "success" | "damage" | undefined;
    if (success) {
      if (act.produces) {
        for (const rule of act.produces) {
          this.addRes(rule.res, this.getActualYield(rule));
        }
      }
      sound = "success";
    } else {
      if (act.failConsumes) {
        for (const rule of act.failConsumes) {
          this.addRes(rule.res, -this.getActualCost(rule));
        }
      }
      sound = "damage";
    }

    if (sound === "success") this.hooks.onSound?.("success");
    if (sound === "damage") this.hooks.onSound?.("damage");
    this.enforceStateBounds();

    return {
      isMenu: false,
      success,
      sound,
      logText: success ? act.logSuccess : act.logFail,
      logClass: success ? "log-success" : "log-damage",
    };
  }

  desperateScavenge(): boolean {
    if (this.state.hull <= this.config.DESPERATE_HULL_COST) return false;
    this.state.hull -= this.config.DESPERATE_HULL_COST;
    this.state.fuel += this.config.DESPERATE_FUEL_YIELD;
    this.enforceStateBounds();
    this.hooks.onSound?.("damage");
    return true;
  }

  forgeUpgrade(tierKey: TierKey, onUpgrade?: () => void): boolean {
    const cost = this.getForgeCost(this.state[tierKey]);
    if (this.state.flux >= cost && this.state[tierKey] < this.config.MAX_TIER) {
      this.state.flux -= cost;
      this.state[tierKey]++;
      if (onUpgrade) onUpgrade();
      this.enforceStateBounds();
      this.hooks.onSound?.("success");
      return true;
    }
    return false;
  }

  setYardCategory(cat: string): void {
    this.state.yardCat = cat;
  }

  buyYardItem(itemKey: string): boolean {
    const item = this.registry.getYardItem(itemKey);
    if (!item || this.state.flux < item.cost) return false;
    this.state.flux -= item.cost;
    (this.state as unknown as Record<string, string>)[item.type] = item.name;
    this.hooks.onSound?.("success");
    return true;
  }

  /** Take a contract or route from the board; a contract pays out at once. */
  acceptMission(mission: MissionDefinition): {
    ok: boolean;
    completed: boolean;
    reason?: "rep" | "fuel" | "active" | "done";
  } {
    if (mission.once && this.state.completedMissions.includes(mission.id)) {
      return { ok: false, completed: false, reason: "done" };
    }
    if (mission.repReq > this.state.rep) return { ok: false, completed: false, reason: "rep" };
    if (mission.costFuel > this.state.fuel) {
      return { ok: false, completed: false, reason: "fuel" };
    }
    if (mission.steps.length > 0 && this.state.mission) {
      return { ok: false, completed: false, reason: "active" };
    }

    this.state.fuel -= mission.costFuel;
    if (mission.steps.length === 0) {
      this.state.flux += mission.rewardFlux;
      this.state.rep += mission.rewardRep;
      if (mission.once && !this.state.completedMissions.includes(mission.id)) {
        this.state.completedMissions.push(mission.id);
      }
      this.enforceStateBounds();
      this.hooks.onSave?.();
      this.hooks.onMission?.({ id: mission.id, label: mission.label });
      this.hooks.onMissionComplete?.({
        id: mission.id,
        label: mission.label,
        rewardFlux: mission.rewardFlux,
        rewardRep: mission.rewardRep,
      });
      return { ok: true, completed: true };
    }

    this.state.mission = {
      id: mission.id,
      label: mission.label,
      steps: [...mission.steps],
      index: 0,
      rewardFlux: mission.rewardFlux,
      rewardRep: mission.rewardRep,
      ...(mission.once ? { once: true } : {}),
    };
    this.hooks.onSave?.();
    this.hooks.onMission?.({ id: mission.id, label: mission.label });
    return { ok: true, completed: false };
  }

  /** The next fixed node while a mission route runs, else undefined. */
  nextRouteNode(): string | undefined {
    const mission = this.state.mission;
    return mission ? mission.steps[mission.index] : undefined;
  }

  /**
   * One step per completed jump. The route ends at the next Mission Hub:
   * all steps walked pays the reward, an unfinished route is abandoned.
   */
  private finishMission(arrivedId: string): {
    completed: { id: string; label: string; rewardFlux: number; rewardRep: number } | null;
    abandoned: { id: string; label: string } | null;
  } {
    const mission = this.state.mission;
    if (!mission) return { completed: null, abandoned: null };
    // Only the step that was actually visited advances: a fixed Hub jump can
    // interrupt the route, and the pending step waits.
    if (mission.index < mission.steps.length && mission.steps[mission.index] === arrivedId) {
      mission.index += 1;
    }
    if (this.registry.getNode(arrivedId)?.isHub !== true)
      return { completed: null, abandoned: null };
    const completed = mission.index >= mission.steps.length;
    this.state.mission = null;
    if (!completed) return { completed: null, abandoned: { id: mission.id, label: mission.label } };
    this.state.flux += mission.rewardFlux;
    this.state.rep += mission.rewardRep;
    if (mission.once && !this.state.completedMissions.includes(mission.id)) {
      this.state.completedMissions.push(mission.id);
    }
    return {
      completed: {
        id: mission.id,
        label: mission.label,
        rewardFlux: mission.rewardFlux,
        rewardRep: mission.rewardRep,
      },
      abandoned: null,
    };
  }

  initiateTravel():
    | { isNavigating: true; choices: Trajectory[] }
    | { isNavigating: false; targetDimId: string; targetDimName: string }
    | null {
    const cost = this.getTravelCost();
    if (this.state.fuel < cost) return null;
    const hasAstrolabe = this.state.module === this.registry.getYardItem("astro")?.name;
    const choices = this.conduit.getTrajectories(
      this.state.jumpCount,
      hasAstrolabe,
      this.nextRouteNode(),
    );
    if (!hasAstrolabe && !choices[0]) return null;
    this.state.fuel -= cost;
    if (hasAstrolabe) {
      this.state.navChoices = choices;
      return { isNavigating: true, choices };
    }
    const choice = choices[0];
    if (!choice) return null;
    this.state.targetDimId = choice.id;
    this.state.targetDimName = choice.name;
    return { isNavigating: false, targetDimId: choice.id, targetDimName: choice.name };
  }

  commitJumpTarget(dimId: string, dimName: string): void {
    this.state.targetDimId = dimId;
    this.state.targetDimName = dimName;
  }

  completeJump(
    targetDimId: string,
    targetDimName: string,
  ): {
    jumpCount: number;
    greenhouseYield: number;
    goblinYield: number;
    missionComplete: { id: string; label: string; rewardFlux: number; rewardRep: number } | null;
    missionAbandoned: { id: string; label: string } | null;
  } {
    this.state.jumpCount++;
    this.state.energy = this.getMaxEnergy();
    let greenhouseYield = 0;
    let goblinYield = 0;
    if (this.state.carriage === this.registry.getYardItem("green")?.name) {
      this.state.fuel += this.config.GREENHOUSE_FUEL_YIELD;
      greenhouseYield = this.config.GREENHOUSE_FUEL_YIELD;
    }
    if (
      this.state.crew === this.registry.getYardItem("goblin")?.name &&
      this.state.hull < this.config.MAX_HULL
    ) {
      this.state.hull = Math.min(
        this.config.MAX_HULL,
        this.state.hull + this.config.GOBLIN_HULL_YIELD,
      );
      goblinYield = this.config.GOBLIN_HULL_YIELD;
    }
    this.state.dimId = targetDimId;
    this.state.dimName = targetDimName;
    this.state.targetDimId = null;
    this.state.targetDimName = null;
    this.state.isSurveyed = false;
    const { completed: missionComplete, abandoned: missionAbandoned } =
      this.finishMission(targetDimId);
    if (missionComplete) this.hooks.onMissionComplete?.(missionComplete);
    this.enforceStateBounds();
    this.hooks.onSave?.();
    return {
      jumpCount: this.state.jumpCount,
      greenhouseYield,
      goblinYield,
      missionComplete,
      missionAbandoned,
    };
  }

  markCutsceneSeen(id: string): void {
    if (!this.state.seenCutscenes) this.state.seenCutscenes = [];
    if (!this.state.seenCutscenes.includes(id)) this.state.seenCutscenes.push(id);
  }

  loadState(saved: SerializedVoyage | null): void {
    if (!saved) return;
    const sanitized = restoreVoyageSave(saved, {
      current: this.state,
      config: this.config,
      hasNode: (id) => this.registry.getNode(id) !== undefined,
    });
    if (!this.registry.getNode(sanitized.dimId)) {
      sanitized.dimId = "hub";
      sanitized.dimName = "Scrapyard Outpost";
      sanitized.isSurveyed = false;
    }
    Object.assign(this.state, sanitized);
    this.state.phase = "START";
    this.conduit.init(sanitized.sectorBag);
    this.enforceStateBounds();
  }

  resetState(preset?: DifficultyPreset): void {
    this.state = createInitialState(this.config);
    if (preset) {
      this.state.difficulty = preset.id;
      if (preset.startFuel !== undefined) this.state.fuel = preset.startFuel;
      // Starting hull can only lower the ceiling, never exceed MAX_HULL.
      if (preset.startHull !== undefined) {
        this.state.hull = Math.min(this.config.MAX_HULL, preset.startHull);
      }
      if (preset.depthStakeMult !== undefined) this.state.depthStakeMult = preset.depthStakeMult;
    }
    this.conduit.init();
  }

  serialize(): SerializedVoyage {
    return serializeVoyage(this.state, { sectorBag: this.conduit.serialize() });
  }
}
