import { beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_CONTENT } from "./helpers/content";
import { createMenu } from "../src/ui/menu";
import type { MenuDeps } from "../src/ui/menu";
import type { ActionQuote } from "../src/game/actionQuote";
import type { SaveState } from "../src/game/types";

const SNAP = {
  phase: "ENCOUNTER",
  flux: 10,
  modules: [],
  carriages: [],
  engineTier: 0,
} as unknown as SaveState;

const QUOTE: ActionQuote = {
  source: "encounter",
  id: "fire-laser",
  label: "Fire Laser",
  requirements: [],
  costs: [{ res: "energy", amount: 3 }],
  gains: [],
  failCosts: [],
  odds: null,
  available: true,
};

function makeDeps(overrides: Partial<MenuDeps> = {}) {
  const voyage = {
    getSnapshot: vi.fn(() => SNAP),
  };
  const registry = {
    getMission: vi.fn(),
    getYardItem: vi.fn(() => ({
      name: "Thruster",
      desc: "Fast",
      cost: 50,
      type: "module",
    })),
  };
  const getQuote = vi.fn(() => QUOTE);
  return {
    voyage,
    registry,
    getQuote,
    content: TEST_CONTENT,
    ...overrides,
  } as unknown as MenuDeps & {
    voyage: typeof voyage;
    registry: typeof registry;
    getQuote: ReturnType<typeof vi.fn<() => ActionQuote>>;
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

  it("syncs action buttons with the quote's availability", () => {
    const deps = makeDeps();
    const menu = createMenu(deps);
    menu.addMenuItem("Fire Laser", () => {}, undefined, "fire-laser");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("Fire Laser");
    expect(b.disabled).toBe(false);
    deps.getQuote.mockReturnValue({ ...QUOTE, available: false });
    menu.syncActiveMenu();
    expect(b.disabled).toBe(true);
  });

  it("shows gains from quote amounts", () => {
    const deps = makeDeps();
    deps.getQuote.mockReturnValue({
      ...QUOTE,
      id: "harvest",
      label: "Harvest",
      gains: [{ res: "flux", amount: 6 }],
    });
    const menu = createMenu(deps);
    menu.addMenuItem("Harvest", () => {}, undefined, "harvest");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("+6 Flux");
  });

  it("marks available action tickets whose next action guarantees a scene", () => {
    const action = vi.fn((actionId: string, odds: number | null) => {
      return actionId === "harvest" && odds === null;
    });
    const deps = makeDeps({
      sceneMarkers: { action, mission: vi.fn(() => false) },
    });
    deps.getQuote.mockReturnValue({
      ...QUOTE,
      id: "harvest",
      label: "Safe Harvest",
      odds: null,
    });
    const menu = createMenu(deps);
    menu.addMenuItem("Safe Harvest", () => {}, undefined, "harvest");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    const mark = b.querySelector(".action-head .scene-mark");
    expect(mark?.textContent).toBe("!");
    expect(mark?.nextElementSibling?.className).toBe("action-name");
    expect(b.querySelector(".action-head .visually-hidden")?.textContent).toContain("story scene");
    expect(action).toHaveBeenCalledWith("harvest", null);

    action.mockClear();
    deps.getQuote.mockReturnValue({ ...QUOTE, id: "harvest", available: false });
    menu.syncActiveMenu();
    expect(b.querySelector(".scene-mark")).toBeNull();
    expect(action).not.toHaveBeenCalled();

    action.mockClear();
    deps.getQuote.mockReturnValue({
      ...QUOTE,
      id: "hub_mission",
      menuTarget: "MISSION_BOARD",
    });
    menu.syncActiveMenu();
    expect(b.querySelector(".scene-mark")).toBeNull();
    expect(action).not.toHaveBeenCalled();
  });

  it("marks an available mission docket whose acceptance guarantees a scene", () => {
    const supply = TEST_CONTENT.missions.supply_delivery!;
    const missionSnap = {
      ...SNAP,
      phase: "MISSION_BOARD",
      fuel: 10,
      rep: 0,
      mission: null,
      carriages: [],
    } as unknown as SaveState;
    const missionMarker = vi.fn((missionId: string) => missionId === supply.id);
    const deps = makeDeps({
      voyage: { getSnapshot: vi.fn(() => missionSnap) },
      sceneMarkers: { action: vi.fn(() => false), mission: missionMarker },
    });
    deps.registry.getMission.mockReturnValue(supply);
    const menu = createMenu(deps);
    menu.addMenuItem("", () => {}, undefined, undefined, undefined, supply.id);
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    const mark = b.querySelector(".shop-name-row .scene-mark");
    expect(mark?.textContent).toBe("!");
    expect(mark?.nextElementSibling?.className).toBe("shop-name");
    expect(b.querySelector(".shop-name")?.textContent).toBe("Supply Delivery");
    expect(b.querySelector(".shop-name-row .visually-hidden")?.textContent).toContain(
      "story scene",
    );
    expect(missionMarker).toHaveBeenCalledWith(supply.id);

    // Unavailable dockets never show the marker.
    missionMarker.mockClear();
    deps.voyage.getSnapshot.mockReturnValue({ ...missionSnap, fuel: 0 });
    menu.syncActiveMenu();
    expect(b.querySelector(".scene-mark")).toBeNull();
    expect(missionMarker).not.toHaveBeenCalled();
  });

  it("renders win odds clamped to 100 and hides the impossible fail branch", () => {
    const deps = makeDeps();
    deps.getQuote.mockReturnValue({
      ...QUOTE,
      id: "raid",
      label: "Raid",
      odds: 1.2,
      failCosts: [{ res: "hull", amount: 20 }],
    });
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
    const deps = makeDeps();
    deps.getQuote.mockReturnValue({
      ...QUOTE,
      id: "raid",
      label: "Raid",
      odds: 0.6,
      failCosts: [{ res: "hull", amount: 20 }],
    });
    const menu = createMenu(deps);
    menu.addMenuItem("Raid", () => {}, undefined, "raid");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("60%");
    expect(b.textContent).toContain("FAIL: -20 Hull");
  });

  it("only lists unmet requirements", () => {
    const deps = makeDeps();
    deps.getQuote.mockReturnValue({
      ...QUOTE,
      id: "gated",
      label: "Gated",
      requirements: [{ key: "weaponTier", required: 2, current: 0, met: false }],
    });
    const menu = createMenu(deps);
    menu.addMenuItem("Gated", () => {}, undefined, "gated");

    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.textContent).toContain("Req: 2");

    deps.getQuote.mockReturnValue({
      ...QUOTE,
      id: "gated",
      label: "Gated",
      requirements: [{ key: "weaponTier", required: 2, current: 2, met: true }],
    });
    menu.syncActiveMenu();
    expect(b.textContent).not.toContain("Req:");
  });

  it("disables yard items the player cannot afford and marks owned ones", () => {
    const yardSnap = {
      ...SNAP,
      phase: "YARD_CATEGORY",
      flux: 10,
      modules: [],
      carriages: [],
    } as SaveState;
    const deps = makeDeps({
      voyage: {
        getSnapshot: vi.fn(() => yardSnap),
      },
    });
    const menu = createMenu(deps);
    menu.addMenuItem("Buy Thruster", () => {}, undefined, undefined, "thruster");
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.disabled).toBe(true);

    const ownedSnap = { ...yardSnap, flux: 999, modules: ["Thruster"] } as SaveState;
    deps.voyage.getSnapshot.mockReturnValue(ownedSnap);
    menu.syncActiveMenu();
    expect(b.disabled).toBe(true);
    expect(b.textContent).toContain("Thruster");
    expect(b.textContent).toContain("Aboard");
  });

  it("renders mission entries from the resolved quote", () => {
    const missionSnap = { ...SNAP, phase: "MISSION_BOARD", fuel: 10, rep: 0 } as SaveState;
    const deps = makeDeps({
      voyage: {
        getSnapshot: vi.fn(() => missionSnap),
      },
    });
    const mission = TEST_CONTENT.missions.supply_delivery!;
    deps.registry.getMission.mockReturnValue(mission);
    const menu = createMenu(deps);
    menu.addMenuItem("", () => {}, undefined, undefined, undefined, mission.id);
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.disabled).toBe(false);
    expect(b.textContent).toContain("Contract");
    expect(b.textContent).toContain(`${mission.costFuel} Fuel`);
    expect(b.textContent).toContain(`+${mission.rewardFlux} Flux`);
    expect(b.textContent).toContain(`+${mission.rewardRep} Rep`);

    const locked = TEST_CONTENT.missions.vip_escort!;
    deps.registry.getMission.mockReturnValue(locked);
    menu.syncActiveMenu();
    expect(b.disabled).toBe(true);
    expect(b.textContent).toContain("Locked");
  });

  it("shows required carriages on the mission docket and locks until installed", () => {
    const locked = TEST_CONTENT.missions.vip_escort!;
    const missingSnap = {
      ...SNAP,
      phase: "MISSION_BOARD",
      fuel: 10,
      rep: 5,
      mission: null,
      carriages: ["Conductor's Carriage"],
    } as SaveState;
    const deps = makeDeps({
      voyage: { getSnapshot: vi.fn(() => missingSnap) },
    });
    deps.registry.getMission.mockReturnValue(locked);
    const menu = createMenu(deps);
    menu.addMenuItem("", () => {}, undefined, undefined, undefined, locked.id);
    menu.syncActiveMenu();
    const b = document.querySelector<HTMLButtonElement>("#encounter-choices button")!;
    expect(b.disabled).toBe(true);
    expect(b.textContent).toContain("Locked");
    expect(b.textContent).toContain("Requires");
    expect(b.textContent).toContain("Passenger Carriage");

    deps.voyage.getSnapshot.mockReturnValue({
      ...missingSnap,
      carriages: ["Conductor's Carriage", "Passenger Carriage"],
    } as SaveState);
    menu.syncActiveMenu();
    expect(b.disabled).toBe(false);
  });
});
