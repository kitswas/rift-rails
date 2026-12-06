// Headless balance simulator. Drives the real EngineService + PhaseMachine with
// stubbed UI so balance analysis matches shipped semantics, and so new actions,
// nodes or plugins appear without harness changes.
import { ConduitDeck } from "../../src/game/conduit";
import { GAME_DATA } from "../../src/game/data";
import { EngineService } from "../../src/game/engine";
import type { EngineDeps, EngineServiceDeps } from "../../src/game/engine";
import { PhaseMachine } from "../../src/game/phaseMachine";
import { Registry } from "../../src/game/registry";
import type {
  ActionId,
  GameAction,
  NodeDefinition,
  Phase,
  SaveState,
  TierKey,
  YardKey,
} from "../../src/game/types";
import { Voyage } from "../../src/game/voyage";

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

/** One entry of the encounter/yard menu, exactly as the UI would render it. */
export interface MenuEntry {
  label: string;
  actId?: ActionId;
  yardId?: YardKey;
  click: () => void;
}

/** Everything a policy may choose at one decision point. */
export type LegalAction =
  | { kind: "explore" }
  | { kind: "jump" }
  | { kind: "desperate" }
  | { kind: "forge"; tier: TierKey }
  | { kind: "menu"; index: number }
  | { kind: "vector"; index: number };

export interface BalanceOptions {
  seed: number;
  /** Test-only: override starting fuel to isolate drift measurements. */
  initialFuel?: number;
}

export function createRegistry(): Registry {
  const registry = new Registry();
  for (const [id, def] of Object.entries(GAME_DATA.actions)) {
    registry.registerAction(id, def as GameAction);
  }
  for (const node of Object.values(GAME_DATA.nodes)) {
    registry.registerNode(node.id, node as NodeDefinition);
  }
  return registry;
}

type EngineFX = NonNullable<EngineServiceDeps["fx"]>;
type EngineSound = NonNullable<EngineServiceDeps["sound"]>;
type EngineCutscene = NonNullable<EngineServiceDeps["cutscene"]>;

// Jump effects are the only async step in the loop; the stub completes them
// synchronously so a run is a pure function of its seed.
function fxStub(): EngineFX {
  return {
    applyThemeStyles: () => {},
    playJumpEffect: (
      _dimId: string,
      _dimName: string,
      onBreach?: () => void,
      onComplete?: () => void,
    ) => {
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

function cutsceneStub(): EngineCutscene {
  return {
    firstCutscene: () => null,
    hasSeen: () => true,
    cutsceneForJump: () => null,
    play: () => {},
  } as unknown as EngineCutscene;
}

export class BalanceDriver {
  readonly registry: Registry;
  readonly conduit: ConduitDeck;
  readonly voyage: Voyage;
  readonly engine: EngineService;
  readonly menu: MenuEntry[] = [];
  readonly log: string[] = [];

  constructor(options: BalanceOptions) {
    this.registry = createRegistry();
    this.conduit = new ConduitDeck({
      runway: GAME_DATA.runway,
      sectorPoolCounts: GAME_DATA.sectorPoolCounts,
      waypointHubInterval: GAME_DATA.config.WAYPOINT_HUB_INTERVAL,
      adjectives: GAME_DATA.procedural.adjectives,
      nouns: GAME_DATA.procedural.nouns,
      random: mulberry32(options.seed),
    });
    this.conduit.init();
    this.voyage = new Voyage(this.registry, GAME_DATA.config, this.conduit, undefined, {
      random: mulberry32(options.seed + 1),
    });

    const menu = this.menu;
    const log = this.log;
    const deps: EngineDeps = {
      syncUI: () => {},
      addMenuItem: (label, onClick, _uiClass, actId, yardId) => {
        menu.push({ label, actId, yardId, click: onClick });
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
      config: GAME_DATA.config,
      voyage: this.voyage,
      deps,
      text: GAME_DATA.text,
      transitions: GAME_DATA.transitions,
      phases: GAME_DATA.phases,
    });

    const phaseMachine = new PhaseMachine({
      transitionTo: (phase) => this.engine.transitionTo(phase),
      executeAction: (actId) => this.engine.executeAction(actId),
      log: (text, cls) => this.engine.log(text, cls ?? this.engine.logClass("logSystem")),
      updateUI: () => this.engine.updateUI(),
      lockdownGameOver: (message) => log.push(message),
      setChoices: () => {},
      resetNav: () => {},
      addMenuItem: deps.addMenuItem,
      clearMenu: deps.clearMenu,
      registry: this.registry,
      voyage: this.voyage,
      text: GAME_DATA.text,
      phases: {
        idle: GAME_DATA.phases.idle ?? "IDLE",
        encounter: GAME_DATA.phases.encounter ?? "ENCOUNTER",
        yardRoot: GAME_DATA.phases.yard_root ?? "YARD_ROOT",
        yardCategory: GAME_DATA.phases.yard_category ?? "YARD_CATEGORY",
        navigating: GAME_DATA.phases.navigating ?? "NAVIGATING",
        jumping: GAME_DATA.phases.jumping ?? "JUMPING",
        dead: GAME_DATA.phases.dead ?? "DEAD",
        stranded: GAME_DATA.phases.stranded ?? "STRANDED",
      },
      resources: {
        module: GAME_DATA.resources.module ?? "module",
        carriage: GAME_DATA.resources.carriage ?? "carriage",
        crew: GAME_DATA.resources.crew ?? "crew",
      },
      classes: {
        btnDesperate: GAME_DATA.dom.classes.btnDesperate ?? "btn-desperate",
        btnTravel: GAME_DATA.dom.classes.btnTravel ?? "btn-travel",
        logSuccess: GAME_DATA.dom.classes.logSuccess ?? "log-success",
      },
      schedule: (fn) => fn(),
      fx: fxStub(),
      sound: soundStub(),
      cutscene: cutsceneStub(),
    });
    this.engine.attachHooks(phaseMachine.hooks);
    this.engine.ignite();
    if (options.initialFuel !== undefined) this.voyage.state.fuel = options.initialFuel;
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
    if (phase === "YARD_CATEGORY") {
      this.menu.forEach((entry, index) => {
        if (!entry.yardId) {
          actions.push({ kind: "menu", index });
          return;
        }
        const item = this.registry.getYardItem(entry.yardId);
        if (item && this.snapshot().flux >= item.cost) actions.push({ kind: "menu", index });
      });
      return actions;
    }

    const snap = this.snapshot();
    const node = this.registry.getNode(snap.dimId);
    const permissions = GAME_DATA.permissions[phase];
    const travelCost = this.voyage.getTravelCost();
    if (permissions?.explore && node && snap.energy >= node.exploreCost) {
      actions.push({ kind: "explore" });
    }
    if (permissions?.travel && snap.fuel >= travelCost) actions.push({ kind: "jump" });
    if (
      permissions?.travel &&
      snap.fuel < travelCost &&
      snap.hull > GAME_DATA.config.DESPERATE_HULL_COST
    ) {
      actions.push({ kind: "desperate" });
    }
    if (permissions?.forge) {
      for (const tier of ["engineTier", "weaponTier"] as const) {
        if (
          snap[tier] < GAME_DATA.config.MAX_TIER &&
          snap.flux >= this.voyage.getForgeCost(snap[tier])
        ) {
          actions.push({ kind: "forge", tier });
        }
      }
    }
    if (phase === "ENCOUNTER") {
      // Mirror the UI: unaffordable actions render disabled, so policies never see them.
      this.menu.forEach((entry, index) => {
        if (!entry.actId) {
          actions.push({ kind: "menu", index });
          return;
        }
        const act = this.registry.getAction(entry.actId);
        if (act && this.voyage.canAffordAction(act)) actions.push({ kind: "menu", index });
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
        break;
      case "desperate":
        this.engine.desperateScavenge();
        break;
      case "forge":
        this.engine.forgeUpgrade(action.tier);
        break;
      case "menu":
        this.menu[action.index]?.click();
        break;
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
}
