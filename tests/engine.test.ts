import { describe, expect, it, vi } from "vitest";
import type { SoundFXService } from "../src/game/audio";
import { ConduitDeck } from "../src/game/conduit";
import { GAME_DATA } from "../src/game/data";
import { EngineService } from "../src/game/engine";
import type { EngineDeps } from "../src/game/engine";
import type { TransitionFXService } from "../src/game/fx";
import { PhaseMachine } from "../src/game/phaseMachine";
import { Registry } from "../src/game/registry";
import { SaveSystem } from "../src/game/save";
import type {
  ActionId,
  DifficultyId,
  DifficultyPreset,
  GameAction,
  Phase,
} from "../src/game/types";
import { Voyage } from "../src/game/voyage";

interface LogEntry {
  msg: string;
  cls: string;
}

function makeStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

function difficulty(id: DifficultyId): DifficultyPreset {
  const preset = GAME_DATA.difficulties[id];
  if (!preset) throw new Error(`missing difficulty preset: ${id}`);
  return preset;
}

interface HarnessOptions {
  random?: () => number;
  getDifficulty?: () => DifficultyPreset | undefined;
  withSchedule?: boolean;
  transitionGraph?: Record<string, Phase[]>;
}

/**
 * The engine wired the way main.ts wires it: real Voyage/Registry/SaveSystem,
 * real PhaseMachine hooks, and only the DOM/audio/fx seam faked.
 */
function makeHarness(options: HarnessOptions = {}) {
  const registry = new Registry();
  for (const [id, action] of Object.entries(GAME_DATA.actions)) {
    registry.registerAction(id, action as GameAction);
  }
  for (const [id, node] of Object.entries(GAME_DATA.nodes)) {
    registry.registerNode(id, node);
  }
  for (const [id, item] of Object.entries(GAME_DATA.yard)) {
    registry.registerYardItem(id, item);
  }
  for (const [id, preset] of Object.entries(GAME_DATA.difficulties)) {
    registry.registerDifficulty(id, preset);
  }

  const conduit = new ConduitDeck({
    runway: GAME_DATA.runway,
    sectorPoolCounts: GAME_DATA.sectorPoolCounts,
    waypointHubInterval: GAME_DATA.config.WAYPOINT_HUB_INTERVAL,
    adjectives: GAME_DATA.procedural.adjectives,
    nouns: GAME_DATA.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();

  const voyageHooks = options.random ? { random: options.random } : {};
  const voyage = new Voyage(registry, GAME_DATA.config, conduit, undefined, voyageHooks);
  const transitions: Phase[] = [];
  voyage.hooks.onTransition = (phase) => transitions.push(phase);

  const storage = makeStorage();
  const save = new SaveSystem({ storage, voyage });

  const logs: LogEntry[] = [];
  const scheduled: (() => void)[] = [];
  const deps = {
    syncUI: vi.fn(),
    addMenuItem: vi.fn((label: string) => label),
    clearMenu: vi.fn(),
    syncActiveMenu: vi.fn(),
    syncSensors: vi.fn(),
    syncSettings: vi.fn(),
    disableAllButtons: vi.fn(),
    showWreck: vi.fn(),
    setChoices: vi.fn(),
    resetNav: vi.fn(),
    appendLog: vi.fn((msg: string, cls: string) => {
      logs.push({ msg, cls });
    }),
    logError: vi.fn(),
    confirmReset: vi.fn(() => true),
    reload: vi.fn(),
    lockUI: vi.fn(),
    showStarted: vi.fn(),
    scrollStarted: vi.fn(),
    onExploreSurveyed: vi.fn(),
    scrollEncounterChoices: vi.fn(),
    showNavScreen: vi.fn(),
    onSyncTabs: vi.fn(),
    onScrollToPane: vi.fn(),
    afterUpdateUI: vi.fn(),
    ...(options.getDifficulty ? { getDifficulty: options.getDifficulty } : {}),
    ...(options.withSchedule === false
      ? {}
      : {
          schedule: vi.fn((fn: () => void) => {
            scheduled.push(fn);
          }),
        }),
  } satisfies EngineDeps;

  const sound = {
    init: vi.fn(),
    playDialogueChime: vi.fn(),
    silenceOnDeath: vi.fn(),
  };

  let jumpCallbacks: { onBreach: () => void; onComplete: () => void } | null = null;
  const fx = {
    init: vi.fn(),
    applyThemeStyles: vi.fn(),
    playJumpEffect: vi.fn(
      (
        _targetDimId: string,
        _targetDimName: string,
        onBreach: () => void,
        onComplete: () => void,
      ) => {
        jumpCallbacks = { onBreach, onComplete };
      },
    ),
  };
  const runJumpEffect = (): void => {
    const callbacks = jumpCallbacks;
    jumpCallbacks = null;
    callbacks?.onBreach();
    callbacks?.onComplete();
  };

  const engine = new EngineService({
    registry,
    config: GAME_DATA.config,
    voyage,
    deps,
    save,
    sound: sound as unknown as SoundFXService,
    fx: fx as unknown as TransitionFXService,
    text: GAME_DATA.text,
    transitions: options.transitionGraph ?? GAME_DATA.transitions,
    phases: GAME_DATA.phases,
  });

  const phaseMachine = new PhaseMachine({
    transitionTo: (phase) => engine.transitionTo(phase),
    executeAction: (actId) => {
      engine.executeAction(actId);
    },
    log: (text, cls) => engine.log(text, cls ?? engine.logClass("logSystem")),
    updateUI: () => engine.updateUI(),
    lockdownGameOver: (msg) => engine.lockdownGameOver(msg),
    setChoices: deps.setChoices,
    resetNav: deps.resetNav,
    addMenuItem: deps.addMenuItem,
    clearMenu: deps.clearMenu,
    registry,
    voyage,
    text: GAME_DATA.text,
    phases: {
      idle: GAME_DATA.phases.idle,
      encounter: GAME_DATA.phases.encounter,
      yardRoot: GAME_DATA.phases.yard_root,
      yardCategory: GAME_DATA.phases.yard_category,
      missionBoard: GAME_DATA.phases.mission_board,
      navigating: GAME_DATA.phases.navigating,
      jumping: GAME_DATA.phases.jumping,
      dead: GAME_DATA.phases.dead,
      stranded: GAME_DATA.phases.stranded,
    },
    showNavScreen: deps.showNavScreen,
    fx: fx as unknown as TransitionFXService,
    sound: sound as unknown as SoundFXService,
  });
  engine.attachHooks(phaseMachine.hooks);

  return {
    engine,
    voyage,
    save,
    storage,
    logs,
    transitions,
    scheduled,
    deps,
    sound,
    fx,
    runJumpEffect,
  };
}

const TERMINAL_RESUMES = [
  {
    label: "wrecked",
    phase: "DEAD" as Phase,
    message: GAME_DATA.text.logDead,
    prepare: (voyage: Voyage) => {
      voyage.state.hull = 0;
    },
  },
  {
    label: "stranded",
    phase: "STRANDED" as Phase,
    message: GAME_DATA.text.logStranded,
    prepare: (voyage: Voyage) => {
      voyage.state.hull = 1;
      voyage.state.fuel = 0;
      voyage.state.energy = 0;
    },
  },
];

describe("EngineService ignite", () => {
  it("starts a fresh voyage in IDLE and defers the scroll", () => {
    const h = makeHarness();

    h.engine.ignite();

    expect(h.voyage.getPhase()).toBe("IDLE");
    expect(h.voyage.getSnapshot()).toMatchObject({
      dimId: "hub",
      dimName: "Scrapyard Outpost",
      hull: GAME_DATA.config.MAX_HULL,
      fuel: GAME_DATA.config.START_FUEL,
      energy: GAME_DATA.config.START_ENERGY,
      jumpCount: 1,
      mission: null,
    });
    expect(h.logs).toEqual([]);
    expect(h.deps.showStarted).toHaveBeenCalledWith(true);
    expect(h.sound.init).toHaveBeenCalledTimes(1);
    expect(h.scheduled).toHaveLength(1);
    expect(h.deps.scrollStarted).not.toHaveBeenCalled();

    h.scheduled[0]?.();

    expect(h.deps.scrollStarted).toHaveBeenCalledTimes(1);
  });

  it("scrolls the started pane immediately when no scheduler is injected", () => {
    const h = makeHarness({ withSchedule: false });

    h.engine.ignite();

    expect(h.deps.scrollStarted).toHaveBeenCalledTimes(1);
  });

  it("applies an explicit difficulty preset over the deps default", () => {
    const easy = difficulty("easy");
    const hard = difficulty("hard");
    const h = makeHarness({ getDifficulty: () => easy });

    h.engine.ignite(hard);

    expect(h.voyage.state.difficulty).toBe(hard.id);
    expect(h.voyage.state.fuel).toBe(hard.startFuel);
    expect(h.voyage.state.hull).toBe(GAME_DATA.config.MAX_HULL);
  });

  it("uses the deps difficulty for a fresh voyage when ignite gets no preset", () => {
    const easy = difficulty("easy");
    const h = makeHarness({ getDifficulty: () => easy });

    h.engine.ignite();

    expect(h.voyage.state.difficulty).toBe(easy.id);
    expect(h.voyage.state.fuel).toBe(easy.startFuel);
  });

  it("resumes a saved voyage, restores its state, and logs the waypoint", () => {
    const h = makeHarness();
    h.voyage.state.dimId = "res";
    h.voyage.state.dimName = "Crimson Wastes";
    h.voyage.state.isSurveyed = true;
    h.voyage.state.jumpCount = 7;
    h.voyage.state.hull = 9;
    h.save.save();
    h.voyage.state.hull = GAME_DATA.config.MAX_HULL;
    h.voyage.state.jumpCount = 1;

    h.engine.ignite();

    expect(h.voyage.getPhase()).toBe("IDLE");
    expect(h.voyage.getSnapshot()).toMatchObject({
      dimId: "res",
      dimName: "Crimson Wastes",
      isSurveyed: true,
      hull: 9,
      jumpCount: 7,
    });
    expect(h.transitions).toEqual(["IDLE"]);
    expect(h.logs).toEqual([
      {
        msg: "[CONDUIT] Resumed trajectory at Crimson Wastes (Waypoint 7).",
        cls: "log-system",
      },
    ]);
    expect(h.fx.applyThemeStyles).toHaveBeenCalledTimes(1);
    expect(h.fx.applyThemeStyles).toHaveBeenCalledWith("Crimson");
  });

  it.each(TERMINAL_RESUMES)(
    "resumes a $label save into $phase and locks down once",
    ({ phase, message, prepare }) => {
      const h = makeHarness();
      prepare(h.voyage);
      h.save.save();

      h.engine.ignite();

      expect(h.voyage.getPhase()).toBe(phase);
      expect(h.transitions).toEqual(["IDLE", phase]);
      expect(h.deps.showWreck).toHaveBeenCalledTimes(1);
      expect(h.deps.showWreck).toHaveBeenCalledWith(message);
      expect(h.sound.silenceOnDeath).toHaveBeenCalledTimes(1);
      expect(h.deps.disableAllButtons).toHaveBeenCalledTimes(1);
      expect(h.deps.lockUI).toHaveBeenCalledTimes(1);
    },
  );
});

describe("EngineService executeActionResult", () => {
  it("applies a successful action once and returns to IDLE", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.voyage.setPhase("ENCOUNTER");
    h.transitions.length = 0;
    const energyBefore = h.voyage.state.energy;

    const result = h.engine.executeActionResult("res_harvest");

    expect(result).toEqual({ isMenu: false, success: true });
    expect(h.voyage.state.energy).toBe(energyBefore - GAME_DATA.config.RES_HARVEST_ENERGY);
    expect(h.voyage.state.flux).toBe(GAME_DATA.config.RES_HARVEST_FLUX);
    expect(h.voyage.getPhase()).toBe("IDLE");
    expect(h.transitions).toEqual(["IDLE"]);
    expect(h.logs).toEqual([{ msg: "Collected Flux from the local rock.", cls: "log-success" }]);
  });

  it("applies a failed action's cost once and returns to IDLE", () => {
    const h = makeHarness({ random: () => 1 });
    h.engine.ignite();
    h.voyage.setPhase("ENCOUNTER");
    h.transitions.length = 0;
    const hullBefore = h.voyage.state.hull;

    const result = h.engine.executeActionResult("hunt_solitary");

    expect(result).toEqual({ isMenu: false, success: false });
    expect(h.voyage.state.hull).toBe(hullBefore - GAME_DATA.config.HUNT_SOLITARY_HULL_DMG);
    expect(h.voyage.getPhase()).toBe("IDLE");
    expect(h.transitions).toEqual(["IDLE"]);
    expect(h.logs).toEqual([
      { msg: "The beast got through and damaged the Hull.", cls: "log-damage" },
    ]);
  });

  it("routes a menu action to its target phase exactly once", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.voyage.setPhase("ENCOUNTER");
    h.transitions.length = 0;

    const result = h.engine.executeActionResult("hub_yard");

    expect(result).toEqual({ isMenu: true, success: true });
    expect(h.voyage.getPhase()).toBe("YARD_ROOT");
    expect(h.transitions).toEqual(["YARD_ROOT"]);
    expect(h.logs).toEqual([]);
    expect(h.deps.addMenuItem).toHaveBeenCalledWith(
      GAME_DATA.text.btnYardModules,
      expect.any(Function),
      undefined,
      `hub_yard_${GAME_DATA.resources.module}`,
    );
  });

  it("returns failure without logging or changing resources for an unaffordable action", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.voyage.setPhase("ENCOUNTER");
    h.voyage.state.energy = 0;
    h.transitions.length = 0;

    const result = h.engine.executeActionResult("res_harvest");

    expect(result).toEqual({ isMenu: false, success: false });
    expect(h.voyage.state.energy).toBe(0);
    expect(h.voyage.state.flux).toBe(0);
    expect(h.logs).toEqual([]);
    expect(h.transitions).toEqual(["IDLE"]);
  });

  it("returns failure without logging for an unknown action id", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.transitions.length = 0;

    const result = h.engine.executeActionResult("no_such_action" as ActionId);

    expect(result).toEqual({ isMenu: false, success: false });
    expect(h.logs).toEqual([]);
    expect(h.transitions).toEqual(["IDLE"]);
  });

  it("locks down once when an action wrecks the hull", () => {
    const h = makeHarness({ random: () => 1 });
    h.engine.ignite();
    h.voyage.setPhase("ENCOUNTER");
    h.voyage.state.hull = GAME_DATA.config.HUNT_SOLITARY_HULL_DMG;
    h.transitions.length = 0;

    const result = h.engine.executeActionResult("hunt_solitary");

    expect(result).toEqual({ isMenu: false, success: false });
    expect(h.voyage.state.hull).toBe(0);
    expect(h.voyage.getPhase()).toBe("DEAD");
    expect(h.transitions).toEqual(["DEAD"]);
    expect(h.deps.showWreck).toHaveBeenCalledTimes(1);
    expect(h.deps.showWreck).toHaveBeenCalledWith(GAME_DATA.text.logDead);
  });

  it("returns to IDLE then locks down once when an action strands the voyage", () => {
    const h = makeHarness({ random: () => 1 });
    h.engine.ignite();
    h.voyage.setPhase("ENCOUNTER");
    h.voyage.state.hull = GAME_DATA.config.DESPERATE_HULL_COST;
    h.voyage.state.fuel = 0;
    h.voyage.state.energy = GAME_DATA.config.HUNT_PACK_ENERGY;
    h.transitions.length = 0;

    const result = h.engine.executeActionResult("hunt_pack");

    expect(result).toEqual({ isMenu: false, success: false });
    expect(h.voyage.state.hull).toBe(GAME_DATA.config.DESPERATE_HULL_COST);
    expect(h.voyage.getPhase()).toBe("STRANDED");
    expect(h.transitions).toEqual(["IDLE", "STRANDED"]);
    expect(h.deps.showWreck).toHaveBeenCalledTimes(1);
    expect(h.deps.showWreck).toHaveBeenCalledWith(GAME_DATA.text.logStranded);
  });
});

describe("EngineService terminal phases", () => {
  it.each(["DEAD", "STRANDED"] as const)(
    "does not re-enter %s after a plugin mutation",
    (terminal) => {
      const h = makeHarness();
      h.engine.ignite();
      if (terminal === "DEAD") {
        h.voyage.state.hull = 0;
      } else {
        h.voyage.state.hull = 1;
        h.voyage.state.fuel = 0;
        h.voyage.state.energy = 0;
      }

      h.engine.notePluginMutation();

      expect(h.voyage.getPhase()).toBe(terminal);
      expect(h.deps.showWreck).toHaveBeenCalledTimes(1);

      h.deps.logError.mockClear();
      h.engine.notePluginMutation();

      expect(h.voyage.getPhase()).toBe(terminal);
      expect(h.deps.showWreck).toHaveBeenCalledTimes(1);
      expect(h.deps.logError).not.toHaveBeenCalled();
    },
  );
});

describe("EngineService travel", () => {
  it("initiates a direct jump, spends fuel once, and completes on the fx callback", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.transitions.length = 0;
    const fuelBefore = h.voyage.state.fuel;

    h.engine.initiateTravel();

    expect(h.voyage.state.fuel).toBe(fuelBefore - GAME_DATA.config.TRAVEL_BASE_FUEL_COST);
    expect(h.voyage.getPhase()).toBe("JUMPING");
    expect(h.voyage.state.targetDimId).toBe(GAME_DATA.runway[1]);
    expect(h.transitions).toEqual(["JUMPING"]);
    expect(h.fx.playJumpEffect).toHaveBeenCalledTimes(1);

    h.runJumpEffect();

    expect(h.voyage.getPhase()).toBe("IDLE");
    expect(h.voyage.state.dimId).toBe(GAME_DATA.runway[1]);
    expect(h.voyage.state.targetDimId).toBeNull();
    expect(h.voyage.state.jumpCount).toBe(2);
    expect(h.transitions).toEqual(["JUMPING", "IDLE"]);
  });

  it("enters NAVIGATING with astrolabe choices for a branching jump", () => {
    const h = makeHarness();
    h.engine.ignite();
    const astro = GAME_DATA.yard["astro"];
    if (!astro) throw new Error("astro yard item missing");
    h.voyage.state.jumpCount = 5;
    h.voyage.state.module = astro.name;
    h.transitions.length = 0;
    const fuelBefore = h.voyage.state.fuel;

    h.engine.initiateTravel();

    expect(h.voyage.getPhase()).toBe("NAVIGATING");
    expect(h.transitions).toEqual(["NAVIGATING"]);
    expect(h.voyage.state.fuel).toBe(fuelBefore - GAME_DATA.config.TRAVEL_BASE_FUEL_COST);
    expect(h.voyage.state.navChoices).toHaveLength(2);
    expect(h.deps.showNavScreen).toHaveBeenCalledWith(true);
    expect(h.deps.setChoices).toHaveBeenCalledWith(h.voyage.state.navChoices);
    expect(h.fx.playJumpEffect).not.toHaveBeenCalled();
  });

  it("does nothing when fuel cannot cover the jump", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.voyage.state.fuel = GAME_DATA.config.TRAVEL_BASE_FUEL_COST - 1;
    h.transitions.length = 0;
    const fuelBefore = h.voyage.state.fuel;

    h.engine.initiateTravel();

    expect(h.voyage.getPhase()).toBe("IDLE");
    expect(h.voyage.state.fuel).toBe(fuelBefore);
    expect(h.voyage.state.targetDimId).toBeNull();
    expect(h.transitions).toEqual([]);
  });
});

describe("EngineService exploreNode", () => {
  it("surveys the current node and enters ENCOUNTER", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.transitions.length = 0;
    const energyBefore = h.voyage.state.energy;
    const hub = GAME_DATA.nodes["hub"];
    if (!hub) throw new Error("hub node missing");

    expect(h.engine.exploreNode()).toBe(true);

    expect(h.voyage.state.energy).toBe(energyBefore - hub.exploreCost);
    expect(h.voyage.state.isSurveyed).toBe(true);
    expect(h.voyage.getPhase()).toBe("ENCOUNTER");
    expect(h.transitions).toEqual(["ENCOUNTER"]);
    expect(h.deps.onExploreSurveyed).toHaveBeenCalledTimes(1);
    expect(h.deps.scrollEncounterChoices).toHaveBeenCalledTimes(1);
    expect(h.sound.playDialogueChime).toHaveBeenCalledTimes(1);
    expect(h.logs).toContainEqual({
      msg: `<b>${hub.label}:</b> ${hub.desc}`,
      cls: "log-event",
    });
  });

  it("returns false without a transition when energy is short or the node is missing", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.transitions.length = 0;
    h.voyage.state.energy = 0;

    expect(h.engine.exploreNode()).toBe(false);

    h.voyage.state.energy = GAME_DATA.config.START_ENERGY;
    h.voyage.state.dimId = "missing";

    expect(h.engine.exploreNode()).toBe(false);
    expect(h.voyage.getPhase()).toBe("IDLE");
    expect(h.transitions).toEqual([]);
    expect(h.logs).toEqual([]);
  });
});

describe("EngineService transitionTo", () => {
  it("rejects a target the current phase does not list", () => {
    const h = makeHarness();
    h.engine.ignite();

    expect(h.engine.transitionTo("YARD_ROOT")).toBe(false);

    expect(h.voyage.getPhase()).toBe("IDLE");
    expect(h.deps.logError).toHaveBeenCalledWith(
      "ILLEGAL TRANSITION: Cannot move from IDLE to YARD_ROOT",
    );
  });

  it("rejects any exit from a terminal phase", () => {
    const h = makeHarness();
    h.engine.ignite();
    h.voyage.state.hull = 0;
    h.engine.notePluginMutation();
    expect(h.voyage.getPhase()).toBe("DEAD");
    h.deps.logError.mockClear();

    expect(h.engine.transitionTo("IDLE")).toBe(false);

    expect(h.voyage.getPhase()).toBe("DEAD");
    expect(h.deps.logError).toHaveBeenCalledWith(
      "ILLEGAL TRANSITION: Cannot move from DEAD to IDLE",
    );
  });

  it("reports a transition from a phase with no graph entry", () => {
    const h = makeHarness({ transitionGraph: {} });

    expect(h.engine.transitionTo("IDLE")).toBe(false);

    expect(h.voyage.getPhase()).toBe("START");
    expect(h.deps.logError).toHaveBeenCalledWith(
      "ILLEGAL TRANSITION: Cannot move from START to IDLE",
    );
  });
});
