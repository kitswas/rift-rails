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

  it("labels unknown plugin traits on tickets while base traits stay glyph-only", () => {
    const request = {
      nodeId: "res",
      problemTag: "supply",
      constraintTag: "Salvage Melt",
      trait: "Salvage Melt",
      targetActionId: "plugin:salvage",
      direct: true,
      status: "open",
      step: 1,
      actorKey: null,
      targetKey: null,
      templateKey: null,
    };
    const state = { ...SNAP, realmRequest: request } as SaveState;
    const deps = makeDeps({
      voyage: { getSnapshot: vi.fn(() => state) },
    } as unknown as Partial<MenuDeps>);
    deps.getQuote.mockReturnValue({ ...QUOTE, id: "plugin:salvage", label: "Salvage Melt" });
    const menu = createMenu(deps);
    menu.addMenuItem("Salvage Melt", () => {}, undefined, "plugin:salvage");
    menu.addMenuItem("Siphon", () => {}, undefined, "res_siphon");
    deps.getQuote.mockReturnValueOnce({ ...QUOTE, id: "plugin:salvage", label: "Salvage Melt" });
    deps.getQuote.mockReturnValueOnce({ ...QUOTE, id: "res_siphon", label: "Siphon" });
    menu.syncActiveMenu();

    const tickets = Array.from(document.querySelectorAll<HTMLButtonElement>(".action-ticket"));
    expect(tickets[0]?.querySelector(".action-trait")?.textContent).toBe("◆");
    expect(tickets[0]?.querySelector(".action-trait-label")?.textContent).toBe("Salvage Melt");
    expect(tickets[0]?.querySelector(".action-trait")?.getAttribute("aria-hidden")).toBe("true");
    expect(tickets[0]?.querySelector(".action-trait")?.getAttribute("aria-label")).toBeNull();
    // Base trait: distinct glyph, no visible text label, labelled as an image.
    expect(tickets[1]?.querySelector(".action-trait-label")).toBeNull();
    expect(tickets[1]?.querySelector(".action-trait")?.textContent).not.toBe("◆");
    expect(tickets[1]?.querySelector(".action-trait")?.getAttribute("role")).toBe("img");
    expect(tickets[1]?.querySelector(".action-trait")?.getAttribute("aria-label")).toMatch(
      /^Trait: /,
    );

    // A second plugin label is visibly distinct from the first.
    const other = {
      ...state,
      realmRequest: { ...request, trait: "Glass Weave", constraintTag: "Glass Weave" },
    } as SaveState;
    deps.voyage.getSnapshot.mockReturnValue(other);
    deps.getQuote.mockReset();
    deps.getQuote.mockReturnValue({ ...QUOTE, id: "plugin:salvage", label: "Glass Weave" });
    menu.syncActiveMenu();
    const label = document.querySelector<HTMLButtonElement>(".action-ticket .action-trait-label");
    expect(label?.textContent).toBe("Glass Weave");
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
