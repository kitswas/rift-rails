import type { ConduitDeck } from "./conduit";
import type { Registry } from "./registry";
import type {
  ActionId,
  DifficultyId,
  GameConfig,
  JournalPage,
  MissionDefinition,
  NumericResource,
  Phase,
  DeepReadonly,
  SaveState,
  SerializedVoyage,
  TierKey,
  Trajectory,
  YardItem,
} from "./types";
import { DEFAULT_DIFFICULTY_ID } from "./types";
import type { DifficultyModule, DifficultyRules } from "./difficulty";
import { resolveActionQuote } from "./actionQuote";
import type { ActionQuote, QuoteSettlement } from "./actionQuote";
import {
  applyBurnerOffer,
  BASE_CARRIAGE_NAME,
  hasCarriage,
  hasModule,
  planYardInstall,
  resolveBurnerOffers,
} from "./outfitting";
import type { BurnerFeedKind, BurnerOffer, OutfitSelection } from "./outfitting";
import { resolveForgeQuote, resolveSurveyQuote, resolveTravelQuote } from "./actionQuote";
import { isOwnedBy } from "./pluginKey";
import { MAX_JOURNAL_PAGES } from "./policy";
import { TUTORIAL_PLUGIN_ID } from "./tutorial";
import { MAX_PERSISTED_RESOURCE } from "./resources";
import { restoreVoyageSave, serializeVoyage } from "./voyageSave";
import { clampNum, finiteNum } from "./guards";
import { devLog } from "./devLog";

const HUB_ID = "hub";
const HUB_NAME = "Scrapyard Outpost";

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
    modules: [],
    carriages: [BASE_CARRIAGE_NAME],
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
    difficulty: DEFAULT_DIFFICULTY_ID,
    tutorialInProgress: false,
    legOpen: false,
    journal: [],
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
  onYardPurchase?: (itemKey: string) => void;
  /** Leg recorded as a Journal page at Hub landing; page is kept in the Journal. */
  onJournalPage?: (page: JournalPage) => void;
  random?: () => number;
}

/** Pure voyage core. Registry + config injected. */
export class Voyage {
  state: SaveState;
  hooks: VoyageHooks;
  private readonly registry: Registry;
  private readonly config: GameConfig;
  private readonly conduit: ConduitDeck;
  private readonly difficulty: DifficultyModule;

  constructor(
    registry: Registry,
    config: GameConfig,
    conduit: ConduitDeck,
    difficulty: DifficultyModule,
    initial?: SaveState,
    hooks: VoyageHooks = {},
  ) {
    this.registry = registry;
    this.config = config;
    this.conduit = conduit;
    this.difficulty = difficulty;
    this.state = structuredClone(initial ?? createInitialState(config));
    this.state.storyProgress ??= {};
    this.state.completedMissions ??= [];
    this.state.legOpen ??= false;
    this.state.journal ??= [];
    this.hooks = hooks;
  }

  /** Closed chapters for the Journal, cloned so callers never alias live pages. */
  getJournal(): JournalPage[] {
    return structuredClone(this.state.journal ?? []);
  }

  getSnapshot(): SaveState {
    // Deep-clone the nested journal so Engine/host snapshots never alias live state.
    return {
      ...this.state,
      modules: [...this.state.modules],
      carriages: [...this.state.carriages],
      journal: structuredClone(this.state.journal ?? []),
    };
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
    this.state.legOpen = false;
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

  /** Resolved rules for the Voyage's current difficulty. */
  getDifficultyRules(): DifficultyRules {
    return this.difficulty.rules(this.state.difficulty);
  }

  private yardByName = (name: string): DeepReadonly<YardItem> | undefined =>
    this.registry.listYardItems().find((item) => item.name === name);

  /** Carriages an active mission reserves: not swappable, sellable or burnable. */
  getProtectedCarriages(): string[] {
    const id = this.state.mission?.id;
    if (!id) return [];
    const required = this.registry.getMission(id)?.requiresCarriages ?? [];
    return required.filter((name) => name !== BASE_CARRIAGE_NAME);
  }

  private node(): { exploreCost: number; actions: readonly ActionId[] } {
    const n = this.registry.getNode(this.state.dimId);
    return { exploreCost: n?.exploreCost ?? 1, actions: n?.actions ?? [] };
  }

  /** Explore cost of the current Realm, from the one node lookup. */
  getExploreCost(): number {
    return this.node().exploreCost;
  }

  /**
   * Pure survival verdict for a landing phase. evaluateSurvival() calls it
   * with the current phase; completeJump calls it with the phase survival
   * will actually be evaluated in (IDLE after the JUMPING effect, otherwise
   * the caller's current phase) so both paths share one rule.
   */
  private survivalOutcome(phase: Phase = this.state.phase): Phase | null {
    if (phase === "DIALOGUE") return null;
    if (this.state.hull <= this.config.DEATH_HULL_THRESHOLD) return "DEAD";
    if (!this.canSurvive(phase)) return "STRANDED";
    return null;
  }

  /** True when the landing survival evaluation will end the voyage. */
  private arrivalIsLethal(): boolean {
    const landingPhase = this.state.phase === "JUMPING" ? "IDLE" : this.state.phase;
    return this.survivalOutcome(landingPhase) !== null;
  }

  getBurnerOffers(): BurnerOffer[] {
    return resolveBurnerOffers({
      state: this.state,
      config: this.config,
      rules: this.getDifficultyRules(),
      yard: this.registry.listYardItems(),
      protectedCarriages: this.getProtectedCarriages(),
    });
  }

  canSurvive(phase: Phase = this.state.phase): boolean {
    if (this.state.hull <= this.config.DEATH_HULL_THRESHOLD) return false;
    if (resolveTravelQuote({ state: this.state, config: this.config, allowed: true }).available) {
      return true;
    }
    // Burner offers are only a way out where feedBurner accepts them: never
    // during the guided tutorial and only in play phases, not mid-jump or in
    // YARD/MISSION_BOARD menus (leaving those returns to ENCOUNTER first).
    const burnerFeedable =
      !this.state.tutorialInProgress && (phase === "IDLE" || phase === "ENCOUNTER");
    if (burnerFeedable && this.getBurnerOffers().length > 0) return true;
    if (phase === "IDLE") {
      const survey = resolveSurveyQuote({
        state: this.state,
        exploreCost: this.getExploreCost(),
        allowed: true,
      });
      if (survey.available) return true;
    }

    // Yard phases exit into ENCOUNTER; survival there is the encounter's
    // affordability check, resolved through the same quotes the menu shows.
    if (phase === "ENCOUNTER" || phase === "YARD_ROOT" || phase === "YARD_CATEGORY") {
      const node = this.node();
      return node.actions.some((actId) => {
        const quote = this.getQuote(actId);
        // Menu actions only navigate; they never make a stranded voyage survivable.
        return quote.menuTarget === undefined && quote.available;
      });
    }
    return false;
  }

  evaluateSurvival(): Phase | null {
    const next = this.survivalOutcome();
    if (next === "DEAD" && this.state.phase !== "DEAD") {
      devLog.info("voyage", `wrecked at waypoint ${this.state.jumpCount}: hull destroyed`);
    } else if (next === "STRANDED" && this.state.phase !== "STRANDED") {
      devLog.info("voyage", `wrecked at waypoint ${this.state.jumpCount}: stranded`);
    }
    return next;
  }

  enforceStateBounds(): void {
    const s = this.state;
    const maxHull = this.config.MAX_HULL;
    // Every player-facing resource is a whole number: no fractions in the HUD,
    // the wreck screen or the save. Floor at the single state choke point.
    s.hull = clampNum(Math.floor(finiteNum(s.hull, maxHull)), 0, maxHull);
    s.fuel = clampNum(Math.floor(finiteNum(s.fuel, 0)), 0, MAX_PERSISTED_RESOURCE);
    s.flux = clampNum(Math.floor(finiteNum(s.flux, 0)), 0, MAX_PERSISTED_RESOURCE);
    s.rep = clampNum(Math.floor(finiteNum(s.rep, 0)), 0, MAX_PERSISTED_RESOURCE);
    s.engineTier = clampNum(Math.floor(finiteNum(s.engineTier, 0)), 0, this.config.MAX_TIER);
    s.weaponTier = clampNum(Math.floor(finiteNum(s.weaponTier, 0)), 0, this.config.MAX_TIER);
    s.energy = clampNum(Math.floor(finiteNum(s.energy, 0)), 0, this.getMaxEnergy());
    s.jumpCount = clampNum(Math.floor(finiteNum(s.jumpCount, 1)), 1, MAX_PERSISTED_RESOURCE);
  }

  assertInvariants(): string[] {
    const breaches: string[] = [];
    if (this.state.hull > this.config.MAX_HULL) breaches.push("Hull > Max");
    if (this.state.hull < 0 || this.state.energy < 0 || this.state.fuel < 0 || this.state.flux < 0)
      breaches.push("Resource dropped below 0");
    return breaches;
  }

  exploreNode(): boolean {
    const quote = resolveSurveyQuote({
      state: this.state,
      exploreCost: this.getExploreCost(),
      allowed: true,
    });
    if (!quote.available) return false;
    this.payCosts(quote);
    this.state.isSurveyed = true;
    this.enforceStateBounds();
    return true;
  }

  private addRes(res: NumericResource, delta: number): void {
    this.state[res] += delta;
  }

  /** Apply a quote's costs and gains exactly as resolved; never reads the state. */
  private payCosts(quote: ActionQuote): void {
    for (const cost of quote.costs) this.addRes(cost.res, -cost.amount);
  }

  private payGains(quote: ActionQuote): void {
    for (const gain of quote.gains) this.addRes(gain.res, gain.amount);
  }

  /** Apply a host-validated numeric delta, then re-clamp the whole state. */
  adjustResource(resource: NumericResource, delta: number): void {
    this.addRes(resource, delta);
    this.enforceStateBounds();
  }

  /** Resolve an action into a quote from the current state; never mutates. */
  getQuote(actionId: ActionId): ActionQuote {
    return resolveActionQuote({
      actionId,
      state: this.state,
      config: this.config,
      rules: this.getDifficultyRules(),
      registry: this.registry,
    });
  }

  /**
   * Apply a resolved quote: spend its costs, roll once against its odds and pay
   * its gains or fail costs. Every amount comes from the quote, never from the
   * state it mutates.
   */
  settleQuote(quote: ActionQuote): QuoteSettlement {
    if (quote.menuTarget !== undefined) return { isMenu: true, menuTarget: quote.menuTarget };
    if (quote.invalid !== undefined) {
      const msg = `${quote.id}: ${quote.invalid}`;
      devLog.error("voyage", `settleQuote rejected: ${msg}`);
      return { isMenu: false, success: false, logText: `Action failed: ${msg}` };
    }
    if (!quote.available) return { isMenu: false, success: false };

    this.payCosts(quote);

    const roll = this.hooks.random?.() ?? 0.5;
    const success = quote.odds === null || roll <= quote.odds;

    let sound: "success" | "damage" | undefined;
    if (success) {
      this.payGains(quote);
      sound = "success";
    } else {
      for (const fail of quote.failCosts) this.addRes(fail.res, -fail.amount);
      sound = "damage";
    }

    if (sound === "success") this.hooks.onSound?.("success");
    if (sound === "damage") this.hooks.onSound?.("damage");
    this.enforceStateBounds();

    const act = this.registry.getAction(quote.id);
    const logText = success ? act?.logSuccess : act?.logFail;
    return {
      isMenu: false,
      success,
      sound,
      ...(logText ? { logText } : {}),
      logClass: success ? "log-success" : "log-damage",
    };
  }

  /**
   * Feed one available Burner offer, selected by kind and optional item name.
   * Burning a carriage that would orphan modules returns the module picker
   * state without mutating until the removals are chosen.
   */
  feedBurner(
    kind: BurnerFeedKind,
    itemName?: string | null,
    selection?: { removeModules?: readonly string[] },
  ): BurnerFeedOutcome | null {
    // Same play phases where a Rift Jump can be initiated: no feeding mid-jump,
    // mid-dialogue, in a terminal state, inside depot/board menus, or in the
    // guided tutorial (it could burn a tutorial-critical part).
    if (this.state.tutorialInProgress) return null;
    if (this.state.phase !== "IDLE" && this.state.phase !== "ENCOUNTER") return null;
    const offers = this.getBurnerOffers();
    const offer = itemName
      ? offers.find((candidate) => candidate.kind === kind && candidate.itemName === itemName)
      : offers.find((candidate) => candidate.kind === kind);
    if (!offer) return null;
    const result = applyBurnerOffer(this.state, offer, this.registry.listYardItems(), {
      ...selection,
      protectedCarriages: this.getProtectedCarriages(),
    });
    if (result.status === "unavailable") return { status: "unavailable", offer };
    if (result.status === "choose-module") {
      return {
        status: "choose-module",
        offer,
        candidates: result.candidates,
        removeCount: result.removeCount,
      };
    }
    this.enforceStateBounds();
    this.hooks.onSound?.("damage");
    return { status: "ready", offer, removedModules: result.removedModules };
  }

  /** Legacy plugin grant op: feed Hull plating to the Burner. */
  desperateScavenge(): boolean {
    return this.feedBurner("plating")?.status === "ready";
  }

  forgeUpgrade(tierKey: TierKey, onUpgrade?: () => void): boolean {
    const quote = resolveForgeQuote({
      tierKey,
      state: this.state,
      config: this.config,
      allowed: true,
    });
    if (!quote.available) return false;
    this.payCosts(quote);
    this.state[tierKey]++;
    if (onUpgrade) onUpgrade();
    this.enforceStateBounds();
    this.hooks.onSound?.("success");
    return true;
  }

  setYardCategory(cat: string): void {
    this.state.yardCat = cat;
  }

  /**
   * Buy one depot item. A full carriage rack or module capacity answers with
   * the choice needed; only a ready plan mutates state and charges Flux.
   */
  buyYardItem(itemKey: string, selection?: OutfitSelection): YardPurchaseResult {
    const item = this.registry.getYardItem(itemKey);
    if (!item) return { status: "unavailable", reason: "missing" };
    const result = planYardInstall(
      {
        engineTier: this.state.engineTier,
        modules: this.state.modules,
        carriages: this.state.carriages,
        flux: this.state.flux,
      },
      item,
      this.yardByName,
      selection,
      this.getProtectedCarriages(),
    );
    if (result.status === "unavailable") return result;
    if (result.status === "choose-carriage") {
      return { status: "needs-carriage-choice", item, candidates: result.candidates };
    }
    if (result.status === "choose-module") {
      return {
        status: "needs-module-choice",
        item,
        candidates: result.candidates,
        removeCount: result.removeCount,
      };
    }
    const { plan } = result;
    this.state.modules = plan.modules;
    this.state.carriages = plan.carriages;
    this.state.flux = plan.flux;
    this.hooks.onSound?.("success");
    this.hooks.onYardPurchase?.(itemKey);
    return {
      status: "installed",
      item,
      removedModules: plan.removedModules,
      removedCarriages: plan.removedCarriages,
    };
  }

  /** Take a contract or route from the board; a contract pays out at once. */
  acceptMission(mission: DeepReadonly<MissionDefinition>): {
    ok: boolean;
    completed: boolean;
    reason?: "rep" | "carriage" | "fuel" | "active" | "done";
  } {
    if (mission.once && this.state.completedMissions.includes(mission.id)) {
      return { ok: false, completed: false, reason: "done" };
    }
    if (mission.repReq > this.state.rep) return { ok: false, completed: false, reason: "rep" };
    const missingCarriage = (mission.requiresCarriages ?? []).find(
      (name) => !hasCarriage(this.state, name),
    );
    if (missingCarriage !== undefined) {
      return { ok: false, completed: false, reason: "carriage" };
    }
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
    const quote = resolveTravelQuote({ state: this.state, config: this.config, allowed: true });
    if (!quote.available) return null;
    const astroName = this.registry.getYardItem("astro")?.name;
    const hasAstrolabe = astroName !== undefined && hasModule(this.state, astroName);
    const choices = this.conduit.getTrajectories(
      this.state.jumpCount,
      hasAstrolabe,
      this.nextRouteNode(),
    );
    if (!hasAstrolabe && !choices[0]) return null;
    this.payCosts(quote);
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
    missionComplete: { id: string; label: string; rewardFlux: number; rewardRep: number } | null;
    missionAbandoned: { id: string; label: string } | null;
  } {
    this.state.jumpCount++;
    this.state.energy = this.getMaxEnergy();
    let greenhouseYield = 0;
    const greenName = this.registry.getYardItem("green")?.name;
    if (greenName !== undefined && hasCarriage(this.state, greenName)) {
      this.state.fuel += this.config.GREENHOUSE_FUEL_YIELD;
      greenhouseYield = this.config.GREENHOUSE_FUEL_YIELD;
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

    const node = this.registry.getNode(targetDimId);
    const isHub = node?.isHub === true;
    if (this.state.tutorialInProgress) {
      // Standalone tutorial keeps mentor locks and escort flow unchanged.
      this.state.legOpen = false;
    } else if (isHub) {
      // DEAD/STRANDED takes precedence over recording the leg at the Hub.
      if (!this.arrivalIsLethal() && this.state.legOpen) {
        const journal = this.state.journal ?? [];
        const page: JournalPage = {
          chapter: (journal[journal.length - 1]?.chapter ?? 0) + 1,
          waypoint: this.state.jumpCount,
          realm: this.state.dimName,
          difficulty: this.state.difficulty,
        };
        this.state.legOpen = false;
        this.state.journal = [...journal, page].slice(-MAX_JOURNAL_PAGES);
        this.hooks.onJournalPage?.(page);
      }
    } else if (node) {
      this.state.legOpen = true;
    } else {
      this.state.legOpen = false;
    }
    this.hooks.onSave?.();
    return {
      jumpCount: this.state.jumpCount,
      greenhouseYield,
      missionComplete,
      missionAbandoned,
    };
  }

  markCutsceneSeen(id: string): void {
    if (!this.state.seenCutscenes) this.state.seenCutscenes = [];
    if (!this.state.seenCutscenes.includes(id)) this.state.seenCutscenes.push(id);
  }

  setTutorialInProgress(value: boolean): void {
    this.state.tutorialInProgress = value;
    if (value) {
      // Tutorial mode owns its own flow: drop any open leg now, not only at the next jump.
      this.state.legOpen = false;
    }
  }

  loadState(saved: SerializedVoyage | null): void {
    if (!saved) return;
    const sanitized = restoreVoyageSave(saved, {
      current: this.state,
      config: this.config,
      hasNode: (id) => this.registry.getNode(id) !== undefined,
    });
    const node = this.registry.getNode(sanitized.dimId);
    if (!node) {
      sanitized.dimId = "hub";
      sanitized.dimName = HUB_NAME;
      sanitized.isSurveyed = false;
      sanitized.legOpen = false;
    } else if (sanitized.tutorialInProgress) {
      sanitized.legOpen = false;
    }
    Object.assign(this.state, sanitized);
    // A save archived mid-tutorial carries the escort route; ordinary voyages
    // never resume it, with or without the plugin mounted.
    if (this.state.mission && isOwnedBy(this.state.mission.id, TUTORIAL_PLUGIN_ID)) {
      this.state.mission = null;
    }
    this.state.phase = "START";
    this.conduit.setSectorPoolCounts(this.getDifficultyRules().sectorPoolCounts);
    this.conduit.init(sanitized.sectorBag);
    this.enforceStateBounds();
  }

  /** Fresh voyage at the given difficulty (Standard when omitted). */
  resetState(id?: DifficultyId): void {
    this.state = createInitialState(this.config);
    const rules = this.difficulty.rules(id);
    devLog.info("voyage", `voyage started (${rules.id})`);
    this.state.difficulty = rules.id;
    this.state.fuel = rules.startFuel;
    this.state.hull = rules.startHull;
    this.conduit.setSectorPoolCounts(rules.sectorPoolCounts);
    this.conduit.init();
  }

  serialize(): SerializedVoyage {
    return serializeVoyage(this.state, { sectorBag: this.conduit.serialize() });
  }
}

export type BurnerFeedOutcome =
  | { status: "unavailable"; offer: BurnerOffer }
  | { status: "choose-module"; offer: BurnerOffer; candidates: string[]; removeCount: number }
  | { status: "ready"; offer: BurnerOffer; removedModules: string[] };

export type YardPurchaseResult =
  | {
      status: "unavailable";
      reason: "missing" | "owned" | "flux" | "invalid" | "carriage-full" | "carriage-locked";
    }
  | { status: "needs-carriage-choice"; item: DeepReadonly<YardItem>; candidates: string[] }
  | {
      status: "needs-module-choice";
      item: DeepReadonly<YardItem>;
      candidates: string[];
      removeCount: number;
    }
  | {
      status: "installed";
      item: DeepReadonly<YardItem>;
      removedModules: string[];
      removedCarriages: string[];
    };
