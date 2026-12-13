import { beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_DATA } from "../src/game/data";
import { DifficultyModule } from "../src/game/difficulty";
import { createMenu } from "../src/ui/menu";
import type { MenuDeps } from "../src/ui/menu";
import type { GameAction, SaveState } from "../src/game/types";

const SNAP = {
  phase: "ENCOUNTER",
  flux: 10,
  module: "Hull",
} as unknown as SaveState;

const RULES = new DifficultyModule({
  presets: GAME_DATA.difficulties,
  config: GAME_DATA.config,
  baselineSectorPoolCounts: GAME_DATA.sectorPoolCounts,
}).rules("normal");

const ACT = {
  id: "fire-laser",
  label: "Fire Laser",
  consumes: [{ res: "energy", amount: () => 3 }],
  produces: [],
  requires: {},
} as unknown as GameAction;

function makeDeps(overrides: Partial<MenuDeps> = {}) {
  const voyage = {
    getSnapshot: vi.fn(() => SNAP),
    getActualCost: vi.fn((_rule?: { amount: (...args: unknown[]) => number }) => 3),
    canAffordAction: vi.fn(() => true),
  };
  const registry = {
    getAction: vi.fn(() => ACT),
    getYardItem: vi.fn(() => ({
      id: "thruster",
      name: "Thruster",
      desc: "Fast",
      cost: 50,
      type: "module",
    })),
  };
  return {
    voyage,
    registry,
    getRules: vi.fn(() => RULES),
    ...overrides,
  } as unknown as MenuDeps & {
    voyage: typeof voyage;
    registry: typeof registry;
  };
}

describe("createMenu", () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="encounter-choices"></div>`;
  });

  it("adds and clears menu items", () => {
    const deps = makeDeps();
    const menu = createMenu(deps);
    const id = menu.addMenuItem("Do thing", () => {}, undefined, "act-1");
    expect(id).toBe("act-1");
    expect(document.querySelectorAll("#encounter-choices button")).toHaveLength(1);
    menu.clearMenu();
    expect(document.querySelectorAll("#encounter-choices button")).toHaveLength(0);
  });

  it("syncs action buttons with affordability", () => {
    const deps = makeDeps();
    const menu = createMenu(deps);
    menu.addMenuItem("Fire Laser", () => {}, undefined, "fire-laser");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("Fire Laser");
    expect(b.disabled).toBe(false);
    deps.voyage.canAffordAction.mockReturnValue(false);
    menu.syncActiveMenu();
    expect(b.disabled).toBe(true);
  });

  it("shows gains from rule amounts", () => {
    const harvest = {
      ...ACT,
      id: "harvest",
      label: "Harvest",
      produces: [{ res: "flux", amount: () => 6 }],
    } as unknown as GameAction;
    const deps = makeDeps();
    deps.registry.getAction.mockReturnValue(harvest);
    const menu = createMenu(deps);
    menu.addMenuItem("Harvest", () => {}, undefined, "harvest");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("+6 Flux");
  });

  it("renders win odds clamped to 100 and hides the impossible fail branch", () => {
    const raid = {
      ...ACT,
      id: "raid",
      label: "Raid",
      probability: () => 1.2,
      failConsumes: [{ res: "hull", amount: () => 20 }],
    } as unknown as GameAction;
    const deps = makeDeps();
    deps.registry.getAction.mockReturnValue(raid);
    deps.voyage.getActualCost.mockImplementation(
      (rule) => rule?.amount(SNAP, GAME_DATA.config, RULES) ?? 3,
    );
    const menu = createMenu(deps);
    menu.addMenuItem("Raid", () => {}, undefined, "raid");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("100%");
    expect(b.textContent).toContain("WIN");
    // At certainty the failure branch can never fire, so it is not shown.
    expect(b.textContent).not.toContain("FAIL");
    expect(b.textContent).not.toContain("-100%");
    expect(b.querySelector(".action-rail")).not.toBeNull();
  });

  it("shows the fail cost while failure is still possible", () => {
    const raid = {
      ...ACT,
      id: "raid",
      label: "Raid",
      probability: () => 0.6,
      failConsumes: [{ res: "hull", amount: () => 20 }],
    } as unknown as GameAction;
    const deps = makeDeps();
    deps.registry.getAction.mockReturnValue(raid);
    deps.voyage.getActualCost.mockImplementation(
      (rule) => rule?.amount(SNAP, GAME_DATA.config, RULES) ?? 3,
    );
    const menu = createMenu(deps);
    menu.addMenuItem("Raid", () => {}, undefined, "raid");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("60%");
    expect(b.textContent).toContain("FAIL: -20 Hull");
  });

  it("only lists unmet requirements", () => {
    const gated = { ...ACT, requires: { weaponTier: 2 } } as unknown as GameAction;
    const deps = makeDeps();
    deps.registry.getAction.mockReturnValue(gated);
    const menu = createMenu(deps);
    menu.addMenuItem("Gated", () => {}, undefined, "gated");

    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("Req: 2");

    deps.voyage.getSnapshot.mockReturnValue({ ...SNAP, weaponTier: 2 } as SaveState);
    menu.syncActiveMenu();
    expect(b.textContent).not.toContain("Req:");
  });

  it("disables yard items the player cannot afford and marks owned ones", () => {
    const yardSnap = { ...SNAP, phase: "YARD_CATEGORY", flux: 10, module: "Hull" } as SaveState;
    const deps = makeDeps({
      voyage: {
        getSnapshot: vi.fn(() => yardSnap),
        getActualCost: vi.fn(() => 3),
        canAffordAction: vi.fn(() => true),
      },
    });
    const menu = createMenu(deps);
    menu.addMenuItem("Buy Thruster", () => {}, undefined, undefined, "thruster");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.disabled).toBe(true);

    const ownedSnap = { ...yardSnap, flux: 999, module: "Thruster" } as SaveState;
    deps.voyage.getSnapshot.mockReturnValue(ownedSnap);
    menu.syncActiveMenu();
    expect(b.disabled).toBe(true);
    expect(b.textContent).toContain("Thruster");
  });
});
