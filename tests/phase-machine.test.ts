import { describe, expect, it, vi } from "vitest";
import { GAME_DATA } from "../src/game/data";
import type { TransitionFXService } from "../src/game/fx";
import { PhaseMachine, type PhaseMachineDeps, type PhaseNames } from "../src/game/phaseMachine";
import type { Registry } from "../src/game/registry";
import type {
  ActionId,
  GameAction,
  MissionDefinition,
  NodeDefinition,
  Phase,
  SaveState,
  YardItem,
} from "../src/game/types";
import type { Voyage } from "../src/game/voyage";

const PHASES: PhaseNames = {
  idle: "IDLE",
  encounter: "ENCOUNTER",
  yardRoot: "YARD_ROOT",
  yardCategory: "YARD_CATEGORY",
  missionBoard: "MISSION_BOARD",
  navigating: "NAVIGATING",
  jumping: "JUMPING",
  dead: "DEAD",
  stranded: "STRANDED",
};

const NODE: NodeDefinition = {
  id: "hub",
  label: "Mission Hub",
  desc: "",
  exploreCost: 1,
  isHub: true,
  actions: [],
};

/** The registry surface the phase hooks touch, faked per test. */
interface FakeRegistry {
  getNode: (id: string) => NodeDefinition | undefined;
  listYardKeys: () => string[];
  getYardItem: (id: string) => YardItem | undefined;
  listMissions: () => MissionDefinition[];
  getAction: (id: ActionId) => GameAction | undefined;
}

interface MachineOptions {
  snapshot?: Partial<SaveState>;
  survival?: Phase | null;
  getNode?: (id: string) => NodeDefinition | undefined;
  /** Which jump-effect callbacks the fake fx fires; the real timeline fires both. */
  fxCallbacks?: "both" | "breach" | "complete" | "none";
  registry?: Partial<FakeRegistry>;
}

function makeMachine(options: MachineOptions = {}) {
  const logs: string[] = [];
  const menu: string[] = [];
  const snapshot = {
    targetDimId: "hub",
    targetDimName: "Scrapyard Outpost",
    mission: null,
    ...options.snapshot,
  } as unknown as SaveState;
  const voyage = {
    getSnapshot: vi.fn(() => snapshot),
    completeJump: vi.fn(() => ({
      jumpCount: 6,
      greenhouseYield: 0,
      goblinYield: 1,
      missionComplete: null,
      missionAbandoned: { id: "m1", label: "Supply Run" },
    })),
    getMaxHull: vi.fn(() => GAME_DATA.config.MAX_HULL),
    evaluateSurvival: vi.fn(() => options.survival ?? null),
  };
  const fxCallbacks = options.fxCallbacks ?? "both";
  const fx = {
    applyThemeStyles: vi.fn(),
    playJumpEffect: vi.fn(
      (
        _targetDimId: string,
        _targetDimName: string,
        onBreach: () => void,
        onComplete: () => void,
      ) => {
        if (fxCallbacks === "both" || fxCallbacks === "breach") onBreach();
        if (fxCallbacks === "both" || fxCallbacks === "complete") onComplete();
      },
    ),
  } as unknown as TransitionFXService;
  const registry: FakeRegistry = {
    getNode: options.getNode ?? (() => NODE),
    listYardKeys: () => [],
    getYardItem: () => undefined,
    listMissions: () => [],
    getAction: () => undefined,
    ...options.registry,
  };
  const transitionTo = vi.fn((_phase: Phase) => true);
  const deps: PhaseMachineDeps = {
    transitionTo,
    executeAction: vi.fn(),
    log: (text) => logs.push(text),
    updateUI: vi.fn(),
    lockdownGameOver: vi.fn(),
    setChoices: vi.fn(),
    resetNav: vi.fn(),
    addMenuItem: (label) => {
      menu.push(label);
      return label;
    },
    clearMenu: () => {
      menu.length = 0;
    },
    registry: registry as unknown as Registry,
    voyage: voyage as unknown as Voyage,
    phases: PHASES,
    fx,
  };
  return { machine: new PhaseMachine(deps), logs, menu, voyage, transitionTo };
}

describe("PhaseMachine jumping", () => {
  it("logs goblin repair as percent and announces an abandoned route", () => {
    const { machine, logs } = makeMachine();
    machine.hooks[PHASES.jumping]?.onEnter?.();
    // 1 hull point of 20 max reads as +5%, never +1%.
    expect(logs.some((line) => line.includes("Goblin Engineer repaired +5%"))).toBe(true);
    expect(logs).toContain("Route abandoned at the hub: Supply Run. No pay.");
  });
});

const BASE_SNAPSHOT = {
  targetDimId: "hub",
  targetDimName: "Scrapyard Outpost",
  mission: null,
} as unknown as SaveState;

/**
 * Structurally hostile but type-plausible saves: the fields a phase reads are
 * empty, unicode, missing from the registry, or semantically malformed. Truly
 * ill-typed missions (steps: null) are outside SaveState's contract and are
 * sanitized at the persistence boundary by voyageSave.
 */
const HOSTILE_SNAPSHOTS: { label: string; snapshot: SaveState }[] = [
  {
    label: "empty target names",
    snapshot: { ...BASE_SNAPSHOT, targetDimId: "", targetDimName: "" },
  },
  {
    label: "unicode target names and a dim id absent from the registry",
    snapshot: {
      ...BASE_SNAPSHOT,
      targetDimId: "missing-星-✦",
      targetDimName: "Ünïcode ✦ 星 Outpost",
    },
  },
  {
    label: "null-ish optional fields",
    snapshot: {
      ...BASE_SNAPSHOT,
      targetDimId: null,
      targetDimName: null,
      mission: null,
      yardCat: null,
      navChoices: [],
      completedMissions: [],
    },
  },
  {
    label: "empty mission steps",
    snapshot: {
      ...BASE_SNAPSHOT,
      mission: { id: "m", label: "", steps: [], index: 0, rewardFlux: 0, rewardRep: 0 },
    },
  },
  {
    label: "malformed mission steps",
    snapshot: {
      ...BASE_SNAPSHOT,
      mission: {
        id: "m",
        label: "Ünïcode",
        steps: ["", "ünïcode"],
        index: 99,
        rewardFlux: Number.NaN,
        rewardRep: -1,
      },
    },
  },
];

describe("PhaseMachine hook totality", () => {
  it.each(Object.values(PHASES))("never throws in %s on hostile snapshots", (phase) => {
    // Both a missing registry node and a present one: getNode must never be trusted.
    for (const node of [undefined, NODE]) {
      const { machine, voyage } = makeMachine({ getNode: () => node });
      for (const { snapshot } of HOSTILE_SNAPSHOTS) {
        voyage.getSnapshot.mockReturnValue(snapshot);
        expect(() => machine.hooks[phase]?.onEnter?.()).not.toThrow();
        expect(() => machine.hooks[phase]?.onExit?.()).not.toThrow();
      }
    }
  });
});

describe("PhaseMachine menu conservation", () => {
  // No phase intentionally keeps menu items: every onEnter that adds some
  // (ENCOUNTER, YARD_ROOT, YARD_CATEGORY, MISSION_BOARD) has a matching
  // onExit that clears the menu. The remaining phases add none.
  it.each(Object.values(PHASES))("%s leaves the menu empty after enter then exit", (phase) => {
    const { machine, menu } = makeMachine({
      snapshot: { yardCat: "module", completedMissions: [] },
      registry: {
        getNode: () => ({ ...NODE, actions: ["scan"] }),
        getAction: () => ({ label: "Scan", requires: {}, consumes: [] }),
        listYardKeys: () => ["thruster"],
        getYardItem: () => ({ name: "Thruster", type: "module", cost: 1, desc: "" }),
        listMissions: () => [
          {
            id: "m1",
            label: "Supply Run",
            desc: "",
            repReq: 0,
            costFuel: 0,
            steps: [],
            rewardFlux: 0,
            rewardRep: 0,
          },
        ],
      },
    });
    machine.hooks[phase]?.onEnter?.();
    // These four phases must actually populate the menu, so the empty check
    // below proves the exit cleared it rather than that nothing was added.
    const addsItems = [PHASES.encounter, PHASES.yardRoot, PHASES.yardCategory, PHASES.missionBoard];
    if (addsItems.includes(phase)) expect(menu.length).toBeGreaterThan(0);
    machine.hooks[phase]?.onExit?.();
    expect(menu).toEqual([]);
  });
});

describe("PhaseMachine jumping control return", () => {
  it.each([null, "DEAD", "STRANDED"] as const)(
    "returns to IDLE exactly once when survival is %s",
    (survival) => {
      const { machine, transitionTo } = makeMachine({ survival });
      machine.hooks[PHASES.jumping]?.onEnter?.();
      const targets = transitionTo.mock.calls.map(([phase]) => phase);
      expect(targets.filter((phase) => phase === PHASES.idle)).toHaveLength(1);
      // A non-clear verdict adds exactly one terminal transition after IDLE;
      // the design returns to IDLE first because survival depends on the phase.
      expect(targets).toEqual(survival ? [PHASES.idle, survival] : [PHASES.idle]);
    },
  );

  it("does not transition when the jump effect never completes", () => {
    const { machine, transitionTo } = makeMachine({ fxCallbacks: "breach" });
    machine.hooks[PHASES.jumping]?.onEnter?.();
    expect(transitionTo).not.toHaveBeenCalled();
  });
});

describe("PhaseMachine phase map", () => {
  it("has exactly one hook per distinct phase name", () => {
    const { machine } = makeMachine();
    const distinct = new Set(Object.values(PHASES));
    expect(distinct.size).toBe(9);
    expect(Object.keys(machine.hooks)).toHaveLength(distinct.size);
    for (const phase of distinct) expect(machine.hooks[phase]).toBeDefined();
  });
});
