import type { PhaseMachineDeps } from "./phaseMachine";
import type { Registry } from "./registry";
import type { Voyage } from "./voyage";
import type { SaveSystem } from "./save";
import type { PersistedPayload } from "./archive";
import type { SoundFXService } from "./audio";
import type { TransitionFXService } from "./fx";
import type { DioramaPipelineService } from "./art";
import type { DifficultyModule } from "./difficulty";
import type { BurnerFeedKind } from "./outfitting";
import type { BurnerFeedOutcome } from "./voyage";
import type { ActionQuote } from "./actionQuote";
import { devLog } from "./devLog";
import type {
  ActionId,
  DifficultyId,
  GameConfig,
  GamePhaseNames,
  Phase,
  StateHook,
  TextStrings,
  TierKey,
  Trajectory,
  YardKey,
} from "./types";

export interface EngineDeps {
  syncUI: () => void;
  addMenuItem: (
    label: string,
    onClick: () => void,
    uiClass?: string,
    actId?: ActionId,
    yardId?: YardKey,
  ) => string;
  clearMenu: () => void;
  syncActiveMenu: () => void;
  syncSensors: () => void;
  syncSettings: () => void;
  disableAllButtons: () => void;
  showWreck?: (logMessage: string) => void;
  setChoices: (choices: Trajectory[]) => void;
  resetNav: () => void;
  appendLog?: (msg: string, cls: string) => void;
  logError?: (msg: string) => void;
  confirmReset?: () => boolean;
  reload?: () => void;
  lockUI?: () => void;
  showStarted?: (started: boolean) => void;
  scrollStarted?: () => void;
  onExploreSurveyed?: () => void;
  scrollEncounterChoices?: () => void;
  showNavScreen?: (visible: boolean) => void;
  schedule?: (fn: () => void, ms: number) => void;
  onSyncTabs?: () => void;
  onScrollToPane?: (index: number) => void;
  readPaletteVar?: (logType: string, varName: string) => string | null;
  /** Runs last in updateUI, after every render has settled. */
  afterUpdateUI?: () => void;
}

export interface LogClasses {
  logSystem: string;
  logEvent: string;
  logDamage: string;
  logHelp: string;
  logLore: string;
}

const DEFAULT_LOG_CLASSES: LogClasses = {
  logSystem: "log-system",
  logEvent: "log-event",
  logDamage: "log-damage",
  logHelp: "log-help",
  logLore: "log-lore",
};

export interface EngineServiceDeps {
  registry: Registry;
  config: GameConfig;
  voyage: Voyage;
  difficulty: DifficultyModule;
  deps: EngineDeps;
  save?: SaveSystem;
  sound?: SoundFXService;
  fx?: TransitionFXService;
  art?: DioramaPipelineService;
  text?: TextStrings;
  glossary?: Record<string, string>;
  transitions: Record<string, readonly Phase[]>;
  phases: GamePhaseNames;
  logClasses?: Partial<LogClasses>;
  phaseMachine?: Partial<PhaseMachineDeps>;
}

export class EngineService {
  hooks: Record<string, StateHook> = {};

  private readonly registry: Registry;
  private readonly config: GameConfig;
  private readonly voyage: Voyage;
  private readonly difficulty: DifficultyModule;
  private readonly deps: EngineDeps;
  private readonly save: SaveSystem | undefined;
  private readonly sound: SoundFXService | undefined;
  private readonly fx: TransitionFXService | undefined;
  private readonly art: DioramaPipelineService | undefined;
  private readonly text: TextStrings | undefined;
  private readonly glossary: Record<string, string> | undefined;
  private readonly transitions: Record<string, readonly Phase[]>;
  private readonly phases: GamePhaseNames;
  private readonly logClasses: LogClasses;

  constructor(deps: EngineServiceDeps) {
    this.registry = deps.registry;
    this.config = deps.config;
    this.voyage = deps.voyage;
    this.difficulty = deps.difficulty;
    this.deps = deps.deps;
    this.save = deps.save;
    this.sound = deps.sound;
    this.fx = deps.fx;
    this.art = deps.art;
    this.text = deps.text;
    this.glossary = deps.glossary;
    this.transitions = deps.transitions;
    this.phases = deps.phases;
    this.logClasses = { ...DEFAULT_LOG_CLASSES, ...deps.logClasses };
  }

  logClass(name: keyof LogClasses): string {
    return this.logClasses[name];
  }

  attachHooks(hooks: Record<string, StateHook>): void {
    this.hooks = hooks;
  }

  private phaseOf(key: keyof GamePhaseNames): Phase {
    return this.phases[key];
  }

  private report(msg: string): void {
    this.deps.logError?.(msg);
  }

  verifyGraphIntegrity(): void {
    const phases = Object.values(this.phases);
    const terminal: Phase[] = [this.phaseOf("dead"), this.phaseOf("stranded")];
    for (const [phase, targets] of Object.entries(this.transitions)) {
      if (targets.length === 0 && !terminal.includes(phase)) {
        this.report(`FATAL: State Machine Deadlock. Phase '${phase}' has no valid exits.`);
      }
      targets.forEach((t) => {
        if (!phases.includes(t)) {
          this.report(
            `FATAL: State Machine Orphan. Phase '${phase}' targets invalid phase '${t}'.`,
          );
        }
      });
    }
  }

  verifyPaletteIntegrity(): void {
    const reader = this.deps.readPaletteVar;
    if (!reader) return;
    const MIN_DELTA_E = 0.08;
    const types = ["damage", "lore", "success", "system", "event", "help"];
    const colorNodes: { name: string; L: number; a: number; b: number }[] = [];

    for (const type of types) {
      const l = parseFloat(reader(type, "--base-l") ?? "") || 0.48;
      const c = parseFloat(reader(type, "--c") ?? "");
      const h = parseFloat(reader(type, "--h") ?? "");

      if (!isNaN(c) && !isNaN(h)) {
        const rad = (h * Math.PI) / 180;
        colorNodes.push({
          name: type,
          L: l,
          a: c * Math.cos(rad),
          b: c * Math.sin(rad),
        });
      }
    }

    for (let i = 0; i < colorNodes.length; i++) {
      for (let j = i + 1; j < colorNodes.length; j++) {
        const c1 = colorNodes[i];
        const c2 = colorNodes[j];
        if (!c1 || !c2) continue;
        const deltaE = Math.hypot(c1.L - c2.L, c1.a - c2.a, c1.b - c2.b);
        if (deltaE < MIN_DELTA_E) {
          this.report(
            `PALETTE INVARIANT BREACH: Log types '${c1.name}' and '${c2.name}' are visually indistinguishable (ΔE_ok = ${deltaE.toFixed(4)} < ${MIN_DELTA_E}).`,
          );
        }
      }
    }
  }

  assertInvariants(): void {
    for (const breach of this.voyage.assertInvariants()) {
      this.report(`INVARIANT BREACH: ${breach}`);
    }
  }

  log(msg: string, styleClass: string): void {
    this.deps.appendLog?.(msg, styleClass);
  }

  inspect(topic: string): void {
    const info = this.glossary?.[topic];
    if (info) {
      this.log(`[INTEL] ${info}`, this.logClasses.logHelp);
    }
  }

  transitionTo(newPhase: Phase): boolean {
    const currentPhase = this.voyage.getPhase();
    const allowed = this.transitions[currentPhase];
    if (!allowed?.includes(newPhase)) {
      this.report(`ILLEGAL TRANSITION: Cannot move from ${currentPhase} to ${newPhase}`);
      return false;
    }
    this.hooks[currentPhase]?.onExit?.();
    this.voyage.setPhase(newPhase);
    if (newPhase !== currentPhase) devLog.info("engine", `phase ${currentPhase} -> ${newPhase}`);
    this.hooks[newPhase]?.onEnter?.();
    this.updateUI();
    return true;
  }

  private evaluateSurvival(): void {
    const next = this.voyage.evaluateSurvival();
    if (next && next !== this.voyage.getPhase()) this.transitionTo(next);
  }

  executeQuote(quote: ActionQuote): { isMenu: boolean; success: boolean } {
    const res = this.voyage.settleQuote(quote);
    if (res.isMenu) {
      if (res.menuTarget) this.transitionTo(res.menuTarget);
      return { isMenu: true, success: true };
    }
    if (res.logText) this.log(res.logText, res.logClass ?? this.logClasses.logSystem);
    const snap = this.voyage.getSnapshot();
    if (snap.hull <= this.config.DEATH_HULL_THRESHOLD) {
      this.transitionTo(this.phaseOf("dead"));
    } else {
      this.transitionTo(this.phaseOf("idle"));
      this.evaluateSurvival();
    }
    return { isMenu: false, success: res.success };
  }

  /** Re-render and re-check survival after a plugin-side state mutation. */
  notePluginMutation(): void {
    this.updateUI();
    this.evaluateSurvival();
  }

  exploreNode(): boolean {
    const snap = this.voyage.getSnapshot();
    const node = this.registry.getNode(snap.dimId);
    if (!node) return false;
    if (snap.energy < node.exploreCost) return false;
    const success = this.voyage.exploreNode();
    if (!success) return false;
    this.deps.onExploreSurveyed?.();
    this.log(
      this.text?.logEncounterTitle(node.label, node.desc) ?? `<b>${node.label}:</b> ${node.desc}`,
      this.logClasses.logEvent,
    );
    this.sound?.playDialogueChime();
    this.transitionTo(this.phaseOf("encounter"));
    this.evaluateSurvival();
    this.deps.scrollEncounterChoices?.();
    return true;
  }

  initiateTravel(): void {
    const travel = this.voyage.initiateTravel();
    if (!travel) return;
    if (travel.isNavigating) {
      this.transitionTo(this.phaseOf("navigating"));
    } else {
      this.finalizeJump(travel.targetDimId, travel.targetDimName);
    }
  }

  finalizeJump(dimId: string, dimName: string): void {
    this.voyage.commitJumpTarget(dimId, dimName);
    this.transitionTo(this.phaseOf("jumping"));
  }

  feedBurner(
    kind: BurnerFeedKind,
    itemName?: string | null,
    removeModules: readonly string[] = [],
  ): BurnerFeedOutcome {
    const outcome = this.voyage.feedBurner(kind, itemName, { removeModules });
    if (!outcome)
      return {
        status: "unavailable",
        offer: { kind, itemName: itemName ?? null, hullCost: 0, fuel: 0 },
      };
    if (outcome.status !== "ready") return outcome;
    const offer = outcome.offer;
    const msg =
      offer.kind === "plating"
        ? (this.text?.logBurnPlating(offer.fuel) ??
          `BURNER: Scrapped Hull plating for ${offer.fuel} Fuel.`)
        : (this.text?.logBurnPart(offer.itemName ?? "", offer.fuel) ??
          `BURNER: Fed ${offer.itemName ?? ""} to the Burner for ${offer.fuel} Fuel.`);
    this.log(msg, this.logClasses.logDamage);
    for (const removed of outcome.removedModules) {
      this.log(
        this.text?.logYardRemoved(removed) ?? `Removed: ${removed}.`,
        this.logClasses.logDamage,
      );
    }
    this.updateUI();
    this.evaluateSurvival();
    return outcome;
  }

  /** Legacy plugin grant op: feed Hull plating to the Burner. */
  desperateScavenge(): boolean {
    return this.feedBurner("plating").status === "ready";
  }

  buildMenuButton(
    label: string,
    onClick: () => void,
    uiClass?: string,
    dataActId?: string,
  ): string {
    return this.deps.addMenuItem(label, onClick, uiClass, dataActId);
  }

  refreshActiveMenu(): void {
    this.deps.syncActiveMenu();
  }

  renderSensors(): void {
    this.deps.syncSensors();
    const snap = this.voyage.getSnapshot();
    if (!snap.isSurveyed) {
      this.fx?.applyThemeStyles(snap.dimName.split(" ")[0] ?? "");
    }
  }

  forgeUpgrade(tierKey: TierKey, onUpgrade?: () => void): void {
    const success = this.voyage.forgeUpgrade(tierKey, onUpgrade);
    if (success) {
      this.updateUI();
      this.evaluateSurvival();
    }
  }

  resetGame(confirmPrompt: boolean = true): void {
    if (confirmPrompt && this.deps.confirmReset && !this.deps.confirmReset()) return;
    this.save?.clear();
    this.deps.reload?.();
  }

  lockdownGameOver(logMessage: string): void {
    // Keep the archive until the player acknowledges the wreck; the New Voyage
    // action clears it. A reload resumes into the same terminal screen.
    this.sound?.silenceOnDeath();
    this.deps.disableAllButtons();
    this.deps.lockUI?.();
    this.deps.showWreck?.(logMessage);
    this.log(logMessage, this.logClasses.logDamage);
  }

  updateUI(): void {
    this.voyage.enforceStateBounds();
    this.deps.syncUI();
    this.refreshActiveMenu();
    this.renderSensors();
    this.assertInvariants();
    this.deps.afterUpdateUI?.();
  }

  /**
   * Start the voyage. `saved` is the already-loaded archive document: omit it
   * to read the archive here, pass null when the caller read none.
   */
  ignite(id?: DifficultyId, saved?: PersistedPayload | null): void {
    this.sound?.init();
    this.deps.showStarted?.(true);
    const document = saved === undefined ? (this.save?.load() ?? null) : saved;
    if (document) {
      this.voyage.loadState(document);
      const snap = this.voyage.getSnapshot();
      this.fx?.applyThemeStyles(snap.dimName.split(" ")[0] ?? "");
      this.log(
        `[CONDUIT] Resumed trajectory at ${snap.dimName} (Waypoint ${snap.jumpCount}).`,
        this.logClasses.logSystem,
      );
    } else {
      if (this.save?.hasSave()) {
        this.save.discardArchive();
        this.log("Auto-save unreadable; starting a new voyage.", this.logClasses.logSystem);
      }
      // Resolve through the module so an unknown id can never reach the Voyage.
      this.voyage.resetState(this.difficulty.rules(id).id);
    }
    this.transitionTo(this.phaseOf("idle"));
    // A resumed save may already be terminal (wrecked or stranded).
    this.evaluateSurvival();
    if (this.deps.schedule) {
      this.deps.schedule(() => {
        this.deps.scrollStarted?.();
      }, 50);
    } else {
      this.deps.scrollStarted?.();
    }
  }

  init(): void {
    this.verifyGraphIntegrity();
    this.verifyPaletteIntegrity();
    this.art?.init();
    this.fx?.init();
    this.deps.syncSettings();
    const snap = this.voyage.getSnapshot();
    this.fx?.applyThemeStyles(snap.dimName.split(" ")[0] ?? "");
    this.log(
      this.text?.initLog ?? "The Crucible Engine hums to life. The rails stretch into infinity.",
      this.logClasses.logSystem,
    );
  }

  syncTabsWithScroll(): void {
    this.deps.onSyncTabs?.();
  }

  scrollToPane(index: number): void {
    this.deps.onScrollToPane?.(index);
  }
}
