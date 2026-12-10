import { describe, expect, it, vi } from "vitest";
import { GAME_DATA } from "../src/game/data";
import type { TransitionFXService } from "../src/game/fx";
import { PhaseMachine, type PhaseMachineDeps, type PhaseNames } from "../src/game/phaseMachine";
import type { Registry } from "../src/game/registry";
import type { SaveState } from "../src/game/types";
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

function makeMachine() {
  const logs: string[] = [];
  const voyage = {
    getSnapshot: vi.fn(
      () =>
        ({
          targetDimId: "hub",
          targetDimName: "Scrapyard Outpost",
          mission: null,
        }) as unknown as SaveState,
    ),
    completeJump: vi.fn(() => ({
      jumpCount: 6,
      greenhouseYield: 0,
      goblinYield: 1,
      missionComplete: null,
      missionAbandoned: { id: "m1", label: "Supply Run" },
    })),
    getMaxHull: vi.fn(() => GAME_DATA.config.MAX_HULL),
    evaluateSurvival: vi.fn(() => null),
  };
  const fx = {
    applyThemeStyles: vi.fn(),
    playJumpEffect: vi.fn((_targetDimId: string, _targetDimName: string, onDone: () => void) =>
      onDone(),
    ),
  } as unknown as TransitionFXService;
  const deps: PhaseMachineDeps = {
    transitionTo: vi.fn(() => true),
    executeAction: vi.fn(),
    log: (text) => logs.push(text),
    updateUI: vi.fn(),
    lockdownGameOver: vi.fn(),
    setChoices: vi.fn(),
    resetNav: vi.fn(),
    addMenuItem: vi.fn(() => ""),
    clearMenu: vi.fn(),
    registry: {
      getNode: () => ({ label: "Mission Hub" }),
    } as unknown as Registry,
    voyage: voyage as unknown as Voyage,
    phases: PHASES,
    fx,
  };
  return { machine: new PhaseMachine(deps), logs };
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
