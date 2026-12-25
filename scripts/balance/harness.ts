// Headless balance simulator. Drives the real EngineService + PhaseMachine with
// stubbed UI so balance analysis matches shipped semantics, and so new actions,
// nodes or plugins appear without harness changes.
import { ConduitDeck } from "../../src/game/conduit";
import { DifficultyModule } from "../../src/game/difficulty";
import { EngineService } from "../../src/game/engine";
import type { EngineDeps, EngineServiceDeps } from "../../src/game/engine";
import { PhaseMachine } from "../../src/game/phaseMachine";
import { Registry } from "../../src/game/registry";
import type {
  ActionId,
  DeepReadonly,
  DifficultyId,
  GameData,
  Phase,
  SaveState,
  TierKey,
  YardKey,
} from "../../src/game/types";
import { isNumericResource } from "../../src/game/types";
import type { BurnerFeedKind } from "../../src/game/outfitting";
import {
  resolveForgeQuote,
  resolveMissionQuote,
  resolveSurveyQuote,
  resolveTravelQuote,
  resolveYardQuote,
} from "../../src/game/actionQuote";
import type { GrantOp } from "../../src/game/workerProtocol";
import { MAX_GRANT_AMOUNT } from "../../src/game/policy";
import { Voyage } from "../../src/game/voyage";
import { HarnessBus } from "./bus";
import type { PluginId } from "./plugins";
import { mountPlugin } from "./plugins";

/** Small seeded RNG so every analysis run is reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mulberry32 with exposed state, so lookahead trials can be paired and rolled back. */
class SeededRng {
  state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/** Let queued plugin promises (storage, grants) settle before the next step. */
export async function flushPlugins(): Promise<void> {
  // Microtask drain: plugin handlers only await storage/grant promises, which
  // settle in microtasks. A timer here would cost ~1ms per game step.
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

/** One entry of the encounter/yard menu, exactly as the UI would render it. */
export interface MenuEntry {
  label: string;
  actId?: ActionId;
  yardId?: YardKey;
  missionId?: string;
  click: () => void;
}

/** Everything a policy may choose at one decision point. */
export type LegalAction =
  | { kind: "explore" }
  | { kind: "jump" }
  | { kind: "burn"; feed: BurnerFeedKind; itemName: string | null }
  | { kind: "forge"; tier: TierKey }
  | { kind: "menu"; index: number }
  | { kind: "vector"; index: number };

export interface BalanceOptions {
  /** Constructed content graph the driver plays; overrides are already baked in. */
  content: DeepReadonly<GameData>;
  seed: number;
  /** Test-only: override starting fuel to isolate drift measurements. */
  initialFuel?: number;
  /** Test-only: start with Engine/Weapon tiers so late-game actions are legal. */
  initialEngineTier?: number;
  initialWeaponTier?: number;
  /** Test-only: start with a yard item equipped, to measure its delta alone. */
  initialYard?: YardKey;
  /** Bundled plugins to mount through their real lifecycle. */
  plugins?: PluginId[];
  /** Difficulty preset applied to the new voyage (default: Normal). */
  difficulty?: DifficultyId;
}

type EngineFX = NonNullable<EngineServiceDeps["fx"]>;
type EngineSound = NonNullable<EngineServiceDeps["sound"]>;

// Jump effects are the only async step in the loop; the stub completes them
// synchronously so a run is a pure function of its seed.
function fxStub(): EngineFX {
  return {
    applyThemeStyles: () => {},
    playJumpEffect: (_dimName: string, onBreach?: () => void, onComplete?: () => void) => {
      onBreach?.();
      onComplete?.();
    },
  } as unknown as EngineFX;
}

function soundStub(): EngineSound {
  return {
    init: () => {},
    playDialogueChime: () => {},
    silenceOnDeath: () => {},
  } as unknown as EngineSound;
}

export class BalanceDriver {
  readonly content: DeepReadonly<GameData>;
  readonly registry: Registry;
  readonly conduit: ConduitDeck;
  readonly difficulty: DifficultyModule;
  readonly voyage: Voyage;
  readonly engine: EngineService;
  readonly menu: MenuEntry[] = [];
  readonly log: string[] = [];
  readonly bus = new HarnessBus();
  readonly rng: SeededRng;
  /** Conduit shuffle stream; checkpointed with the bag for paired trials. */
  readonly conduitRng: SeededRng;
  readonly hasPlugins: boolean;
  /** Namespaced ids registered by mounted plugins, e.g. "rift-salvager:salvage_melt". */
  readonly pluginActions: string[] = [];
  readonly pluginNodes: string[] = [];
  /** Non-menu hub actions taken since the last jump, so policies can leave. */
  servicesThisHub = 0;

  constructor(options: BalanceOptions) {
    this.content = options.content;
    this.registry = Registry.from(options.content);
    this.difficulty = new DifficultyModule({
      presets: this.content.difficulties,
      config: this.content.config,
      baselineSectorPoolCounts: this.content.sectorPoolCounts,
    });
    this.hasPlugins = (options.plugins ?? []).length > 0;
    this.rng = new SeededRng(options.seed + 1);
    this.conduitRng = new SeededRng(options.seed);
    this.conduit = new ConduitDeck({
      runway: this.content.runway,
      sectorPoolCounts: this.content.sectorPoolCounts,
      waypointHubInterval: this.content.config.WAYPOINT_HUB_INTERVAL,
      adjectives: this.content.procedural.adjectives,
      nouns: this.content.procedural.nouns,
      random: () => this.conduitRng.next(),
      // Same rule as main.ts: every namespaced node joins the sector bag.
      getExtraNodeIds: () => this.registry.listNodeIds().filter((id) => id.includes(":")),
    });
    this.voyage = new Voyage(
      this.registry,
      this.content.config,
      this.conduit,
      this.difficulty,
      undefined,
      {
        random: () => this.rng.next(),
        onTransition: (phase) => {
          this.bus.emit("onEnter", { phase });
          if (phase === "DEAD" || phase === "STRANDED") this.bus.emit("onDeath", { phase });
        },
        onSave: () => {
          this.bus.emit("onSave", {});
          this.bus.emit("afterJump", { jumpCount: this.voyage.getSnapshot().jumpCount });
        },
        onMission: (mission) =>
          this.bus.emit("afterMission", { missionId: mission.id, label: mission.label }),
        onMissionComplete: (mission) =>
          this.bus.emit("afterMissionComplete", {
            missionId: mission.id,
            label: mission.label,
            rewardFlux: mission.rewardFlux,
            rewardRep: mission.rewardRep,
          }),
      },
    );

    // Plugins mount before the bag is first shuffled, so their nodes can appear.
    for (const pluginId of options.plugins ?? []) {
      mountPlugin(pluginId, {
        registry: this.registry,
        bus: this.bus,
        state: () => this.voyage.getSnapshot(),
        grant: (op) => this.grant(op),
        onAction: (_pluginId, _localId, resolvedId) => this.pluginActions.push(resolvedId),
        onNode: (_pluginId, _localId, resolvedId) => this.pluginNodes.push(resolvedId),
        log: (message) => this.log.push(message),
      });
    }

    const menu = this.menu;
    const log = this.log;
    const deps: EngineDeps = {
      syncUI: () => {},
      addMenuItem: (
        label: string,
        onClick: () => void,
        _uiClass?: string,
        actId?: string,
        yardId?: string,
        missionId?: string,
      ) => {
        menu.push({
          label,
          click: onClick,
          ...(actId === undefined ? {} : { actId }),
          ...(yardId === undefined ? {} : { yardId }),
          ...(missionId === undefined ? {} : { missionId }),
        });
        return String(menu.length - 1);
      },
      clearMenu: () => {
        menu.length = 0;
      },
      syncActiveMenu: () => {},
      syncSensors: () => {},
      syncSettings: () => {},
      disableAllButtons: () => {},
      setChoices: () => {},
      resetNav: () => {},
      appendLog: (message) => {
        log.push(message);
      },
    };

    this.engine = new EngineService({
      registry: this.registry,
      config: this.content.config,
      voyage: this.voyage,
      difficulty: this.difficulty,
      deps,
      text: this.content.text,
      transitions: this.content.transitions,
      phases: this.content.phases,
    });

    const phaseMachine = new PhaseMachine({
      transitionTo: (phase) => this.engine.transitionTo(phase),
      executeQuote: (quote) => {
        // Mirrors main.ts: every resolved action emits before/afterAction.
        this.bus.emit("beforeAction", { actionId: quote.id });
        const success = this.engine.executeQuote(quote).success;
        this.bus.emit("afterAction", { actionId: quote.id, success });
        return success;
      },
      log: (text, cls) => this.engine.log(text, cls ?? this.engine.logClass("logSystem")),
      updateUI: () => this.engine.updateUI(),
      lockdownGameOver: (message) => log.push(message),
      setChoices: () => {},
      resetNav: () => {},
      addMenuItem: deps.addMenuItem,
      clearMenu: deps.clearMenu,
      registry: this.registry,
      voyage: this.voyage,
      text: this.content.text,
      phases: {
        idle: this.content.phases.idle ?? "IDLE",
        encounter: this.content.phases.encounter ?? "ENCOUNTER",
        yardRoot: this.content.phases.yard_root ?? "YARD_ROOT",
        yardCategory: this.content.phases.yard_category ?? "YARD_CATEGORY",
        missionBoard: this.content.phases.mission_board ?? "MISSION_BOARD",
        navigating: this.content.phases.navigating ?? "NAVIGATING",
        jumping: this.content.phases.jumping ?? "JUMPING",
        dead: this.content.phases.dead ?? "DEAD",
        stranded: this.content.phases.stranded ?? "STRANDED",
      },
      resources: {
        module: this.content.resources.module ?? "module",
        carriage: this.content.resources.carriage ?? "carriage",
      },
      classes: {
        btnBurner: this.content.dom.classes.btnBurner ?? "btn-burner",
        btnTravel: this.content.dom.classes.btnTravel ?? "btn-travel",
        btnAction: this.content.dom.classes.btnAction ?? "btn-action",
        logSuccess: this.content.dom.classes.logSuccess ?? "log-success",
      },
      fx: fxStub(),
      sound: soundStub(),
      chooseRemoval: async (_dialog, request) => request.candidates[0] ?? null,
    });
    this.engine.attachHooks(phaseMachine.hooks);
    this.engine.ignite(options.difficulty);
    if (options.initialFuel !== undefined) this.voyage.state.fuel = options.initialFuel;
    if (options.initialEngineTier !== undefined) {
      this.voyage.state.engineTier = options.initialEngineTier;
    }
    if (options.initialWeaponTier !== undefined) {
      this.voyage.state.weaponTier = options.initialWeaponTier;
    }
    if (options.initialYard) {
      const item = this.registry.getYardItem(options.initialYard);
      if (item && item.type === "module") this.voyage.state.modules.push(item.name);
      else if (item && item.type === "carriage") this.voyage.state.carriages.push(item.name);
    }
    this.voyage.enforceStateBounds();
  }

  /** Host-side grant handling; clamps amounts like the real host (permissions are not modeled). */
  private grant(op: GrantOp): Promise<{ ok: boolean; reason?: string }> {
    switch (op.kind) {
      case "adjustResource": {
        if (!isNumericResource(op.resource)) {
          return Promise.resolve({ ok: false, reason: `unknown resource ${op.resource}` });
        }
        if (typeof op.amount !== "number" || !Number.isFinite(op.amount)) {
          return Promise.resolve({ ok: false, reason: "amount out of range" });
        }
        if (Math.abs(op.amount) > MAX_GRANT_AMOUNT) {
          return Promise.resolve({ ok: false, reason: "amount out of range" });
        }
        this.voyage.adjustResource(op.resource, op.amount);
        return Promise.resolve({ ok: true });
      }
      case "executeAction": {
        this.bus.emit("beforeAction", { actionId: op.actionId });
        const quote = this.voyage.getQuote(op.actionId);
        let ok: boolean;
        if (this.engine) {
          ok = this.engine.executeQuote(quote).success;
        } else {
          const settled = this.voyage.settleQuote(quote);
          ok = settled.isMenu ? true : settled.success;
        }
        this.bus.emit("afterAction", { actionId: op.actionId, success: ok });
        return Promise.resolve({ ok });
      }
      case "explore":
        return Promise.resolve({
          ok: this.engine ? this.engine.exploreNode() : this.voyage.exploreNode(),
        });
      case "desperateScavenge":
        return Promise.resolve({
          ok: this.engine ? this.engine.desperateScavenge() : this.voyage.desperateScavenge(),
        });
    }
  }

  snapshot(): SaveState {
    return this.voyage.getSnapshot();
  }

  phase(): Phase {
    return this.voyage.getPhase();
  }

  isTerminal(): boolean {
    const phase = this.phase();
    return phase === "DEAD" || phase === "STRANDED";
  }

  legalActions(): LegalAction[] {
    const phase = this.phase();
    const actions: LegalAction[] = [];
    if (phase === "DEAD" || phase === "STRANDED") return actions;

    if (phase === "NAVIGATING") {
      this.snapshot().navChoices.forEach((_choice, index) =>
        actions.push({ kind: "vector", index }),
      );
      return actions;
    }
    if (phase === "YARD_ROOT") {
      this.menu.forEach((_entry, index) => actions.push({ kind: "menu", index }));
      return actions;
    }
    if (phase === "MISSION_BOARD") {
      const snap = this.snapshot();
      this.menu.forEach((entry, index) => {
        if (!entry.missionId) {
          actions.push({ kind: "menu", index });
          return;
        }
        const mission = this.registry.getMission(entry.missionId);
        if (!mission) return;
        // Same quote the UI renders: locked, unaffordable, or a busy route is not clickable.
        if (resolveMissionQuote({ mission, state: snap }).available) {
          actions.push({ kind: "menu", index });
        }
      });
      return actions;
    }
    if (phase === "YARD_CATEGORY") {
      const snap = this.snapshot();
      this.menu.forEach((entry, index) => {
        if (!entry.yardId) {
          actions.push({ kind: "menu", index });
          return;
        }
        const item = this.registry.getYardItem(entry.yardId);
        if (
          item &&
          resolveYardQuote({
            itemKey: entry.yardId,
            item,
            state: snap,
            protectedCarriages: this.voyage.getProtectedCarriages(),
          }).available
        ) {
          actions.push({ kind: "menu", index });
        }
      });
      return actions;
    }

    const snap = this.snapshot();
    const node = this.registry.getNode(snap.dimId);
    const permissions = this.content.permissions[phase];
    if (node) {
      const survey = resolveSurveyQuote({
        state: snap,
        exploreCost: node.exploreCost,
        allowed: permissions?.explore === true,
      });
      if (survey.available) actions.push({ kind: "explore" });
    }
    const travel = resolveTravelQuote({
      state: snap,
      config: this.content.config,
      allowed: true,
    });
    if (permissions?.travel && travel.available) actions.push({ kind: "jump" });
    if (permissions?.travel && !travel.available) {
      for (const offer of this.voyage.getBurnerOffers()) {
        actions.push({ kind: "burn", feed: offer.kind, itemName: offer.itemName });
      }
    }
    if (permissions?.forge) {
      for (const tier of ["engineTier", "weaponTier"] as const) {
        const forge = resolveForgeQuote({
          tierKey: tier,
          state: snap,
          config: this.content.config,
          allowed: true,
        });
        if (forge.available) actions.push({ kind: "forge", tier });
      }
    }
    if (phase === "ENCOUNTER") {
      // Mirror the UI: unaffordable actions render disabled, so policies never see them.
      this.menu.forEach((entry, index) => {
        if (!entry.actId) {
          actions.push({ kind: "menu", index });
          return;
        }
        if (this.voyage.getQuote(entry.actId).available) actions.push({ kind: "menu", index });
      });
    }
    return actions;
  }

  apply(action: LegalAction): void {
    switch (action.kind) {
      case "explore":
        this.engine.exploreNode();
        break;
      case "jump":
        this.engine.initiateTravel();
        this.servicesThisHub = 0;
        break;
      case "burn": {
        let removeModules: string[] = [];
        for (;;) {
          const outcome = this.engine.feedBurner(action.feed, action.itemName, removeModules);
          if (outcome.status !== "choose-module") break;
          removeModules = [...removeModules, ...outcome.candidates.slice(0, outcome.removeCount)];
        }
        break;
      }
      case "forge":
        this.engine.forgeUpgrade(action.tier);
        break;
      case "menu": {
        const atHub = this.registry.getNode(this.snapshot().dimId)?.isHub === true;
        this.menu[action.index]?.click();
        if (atHub) this.servicesThisHub += 1;
        break;
      }
      case "vector": {
        const choice = this.snapshot().navChoices[action.index];
        if (choice) {
          const committed = this.conduit.commitTrajectory(choice);
          this.engine.finalizeJump(committed.dimId, committed.dimName);
        }
        break;
      }
    }
  }

  /** Snapshot for lookahead trials; restore() rebuilds the menu from the phase. */
  checkpoint(): Checkpoint {
    return {
      phase: this.phase(),
      state: JSON.stringify(this.voyage.state),
      bag: this.conduit.serialize(),
      rng: this.rng.state,
      conduitRng: this.conduitRng.state,
      services: this.servicesThisHub,
    };
  }

  restore(checkpoint: Checkpoint): void {
    Object.assign(this.voyage.state, JSON.parse(checkpoint.state) as SaveState);
    this.rng.state = checkpoint.rng;
    this.conduitRng.state = checkpoint.conduitRng;
    this.servicesThisHub = checkpoint.services;
    this.conduit.init(checkpoint.bag);
    this.menu.length = 0;
    // Re-enter the phase so its onEnter rebuilds the menu. Menus are owned by
    // their phase; restoring only the state left them empty.
    const source: Record<string, string> = {
      ENCOUNTER: "IDLE",
      MISSION_BOARD: "ENCOUNTER",
      YARD_ROOT: "ENCOUNTER",
      YARD_CATEGORY: "YARD_ROOT",
    };
    const from = source[checkpoint.phase];
    if (from) {
      this.voyage.state.phase = from;
      this.engine.transitionTo(checkpoint.phase);
    } else {
      this.voyage.state.phase = checkpoint.phase;
    }
  }
}

interface Checkpoint {
  phase: Phase;
  state: string;
  bag: string[];
  rng: number;
  conduitRng: number;
  services: number;
}
