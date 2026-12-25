import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { DifficultyModule } from "../src/game/difficulty";
import {
  BASE_CARRIAGE,
  BASE_CARRIAGE_NAME,
  applyBurnerOffer,
  maxCarriages,
  moduleCapacity,
  planModuleTrim,
  planYardInstall,
  removableCarriages,
  resolveBurnerOffers,
  yardLookup,
} from "../src/game/outfitting";
import { Registry } from "../src/game/registry";
import { createInitialState, Voyage } from "../src/game/voyage";
import { TEST_CONTENT } from "./helpers/content";
import { contentRegistry } from "./helpers/contentRegistry";

const CONFIG = TEST_CONTENT.config;
const LOOKUP = yardLookup(contentRegistry().listYardItems());
const YARD = contentRegistry();
const ITEMS = {
  astro: YARD.getYardItem("astro")!,
  exo: YARD.getYardItem("exo")!,
  map: YARD.getYardItem("map")!,
  green: YARD.getYardItem("green")!,
  cargo: YARD.getYardItem("cargo")!,
  passenger: YARD.getYardItem("passenger")!,
  conductor: YARD.getYardItem("conductor")!,
};

function outfit(overrides: Partial<ReturnType<typeof makeState>> = {}) {
  return makeState(overrides);
}

function makeState(overrides: Partial<ReturnType<typeof createInitialState>> = {}) {
  return { ...createInitialState(CONFIG), flux: 200, ...overrides };
}

function makeVoyage(): Voyage {
  const registry = Registry.from(TEST_CONTENT);
  const difficulty = new DifficultyModule({
    presets: TEST_CONTENT.difficulties,
    config: CONFIG,
    baselineSectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
  });
  const conduit = new ConduitDeck({
    runway: TEST_CONTENT.runway,
    sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
    waypointHubInterval: CONFIG.WAYPOINT_HUB_INTERVAL,
    adjectives: TEST_CONTENT.procedural.adjectives,
    nouns: TEST_CONTENT.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  const voyage = new Voyage(registry, CONFIG, conduit, difficulty, undefined, {
    random: () => 0.5,
  });
  voyage.resetState();
  return voyage;
}

describe("outfitting capacities", () => {
  it("starts with the protected Conductor's Carriage and no modules", () => {
    const state = createInitialState(CONFIG);
    expect(state.modules).toEqual([]);
    expect(state.carriages).toEqual([BASE_CARRIAGE_NAME]);
    expect(BASE_CARRIAGE.moduleSlots).toBe(1);
    expect(BASE_CARRIAGE.base).toBe(true);
  });

  it("caps carriages at 1 + engine tier including the base carriage", () => {
    expect([0, 1, 2, 3].map(maxCarriages)).toEqual([1, 2, 3, 4]);
    expect(maxCarriages(CONFIG.MAX_TIER)).toBe(4);
  });

  it("sums module slots across installed carriages with no extra engine slot", () => {
    expect(moduleCapacity([], LOOKUP)).toBe(0);
    expect(moduleCapacity([BASE_CARRIAGE_NAME], LOOKUP)).toBe(1);
    expect(moduleCapacity([BASE_CARRIAGE_NAME, "Greenhouse"], LOOKUP)).toBe(2);
    expect(
      moduleCapacity(
        [BASE_CARRIAGE_NAME, "Greenhouse", "Cargo Carrier", "Passenger Carriage"],
        LOOKUP,
      ),
    ).toBe(7);
    expect(moduleCapacity([BASE_CARRIAGE_NAME, "Unknown Carriage"], LOOKUP)).toBe(1);
  });

  it("ships the three sellable carriages with their slots and costs", () => {
    expect(ITEMS.green).toMatchObject({
      name: "Greenhouse",
      type: "carriage",
      cost: 36,
      moduleSlots: 1,
    });
    expect(ITEMS.cargo).toMatchObject({
      name: "Cargo Carrier",
      type: "carriage",
      cost: 32,
      moduleSlots: 3,
    });
    expect(ITEMS.passenger).toMatchObject({
      name: "Passenger Carriage",
      type: "carriage",
      cost: 24,
      moduleSlots: 2,
    });
    expect(YARD.listYardKeys().filter((key) => YARD.getYardItem(key)?.type === "carriage")).toEqual(
      ["conductor", "green", "cargo", "passenger"],
    );
  });

  it("never removes the protected base carriage from candidates", () => {
    expect(removableCarriages([BASE_CARRIAGE_NAME, "Greenhouse", "Cargo Carrier"], LOOKUP)).toEqual(
      ["Greenhouse", "Cargo Carrier"],
    );
  });
});

describe("planYardInstall", () => {
  it("installs an affordable module when capacity is free", () => {
    const result = planYardInstall(outfit({ flux: 20 }), ITEMS.astro, LOOKUP);
    expect(result).toEqual({
      status: "ready",
      plan: {
        modules: ["Astrolabe"],
        carriages: [BASE_CARRIAGE_NAME],
        removedModules: [],
        removedCarriages: [],
        flux: 10,
      },
    });
  });

  it("rejects duplicate items and short Flux", () => {
    expect(planYardInstall(outfit({ modules: ["Astrolabe"] }), ITEMS.astro, LOOKUP)).toEqual({
      status: "unavailable",
      reason: "owned",
    });
    expect(
      planYardInstall(
        outfit({ carriages: [BASE_CARRIAGE_NAME, "Greenhouse"] }),
        ITEMS.green,
        LOOKUP,
      ),
    ).toEqual({ status: "unavailable", reason: "owned" });
    expect(planYardInstall(outfit({ flux: 0 }), ITEMS.astro, LOOKUP)).toEqual({
      status: "unavailable",
      reason: "flux",
    });
  });

  it("offers available module removals when module capacity is full", () => {
    const state = outfit({ modules: ["Astrolabe"], flux: 30 });
    const first = planYardInstall(state, ITEMS.exo, LOOKUP);
    expect(first).toEqual({
      status: "choose-module",
      candidates: ["Astrolabe"],
      removeCount: 1,
    });
    const ready = planYardInstall(state, ITEMS.exo, LOOKUP, { removeModules: ["Astrolabe"] });
    expect(ready).toEqual({
      status: "ready",
      plan: {
        modules: ["Exoplating"],
        carriages: [BASE_CARRIAGE_NAME],
        removedModules: ["Astrolabe"],
        removedCarriages: [],
        flux: 6,
      },
    });
  });

  it("refuses carriage purchases at tier 0 because only the base carriage can sit there", () => {
    expect(planYardInstall(outfit({ engineTier: 0 }), ITEMS.green, LOOKUP)).toEqual({
      status: "unavailable",
      reason: "carriage-full",
    });
    expect(planYardInstall(outfit({ engineTier: 0 }), ITEMS.cargo, LOOKUP)).toEqual({
      status: "unavailable",
      reason: "carriage-full",
    });
  });

  it("lists only removable drop candidates when the carriage rack is full", () => {
    const state = outfit({
      engineTier: 1,
      carriages: [BASE_CARRIAGE_NAME, "Greenhouse"],
      modules: ["Exoplating", "Astrolabe"],
    });
    const result = planYardInstall(state, ITEMS.cargo, LOOKUP);
    expect(result).toEqual({
      status: "choose-carriage",
      candidates: ["Greenhouse"],
    });
    expect(
      planYardInstall(state, ITEMS.cargo, LOOKUP, { removeCarriages: [BASE_CARRIAGE_NAME] }),
    ).toEqual({ status: "unavailable", reason: "invalid" });
    expect(
      planYardInstall(state, ITEMS.cargo, LOOKUP, { removeCarriages: ["Greenhouse"] }),
    ).toEqual({
      status: "ready",
      plan: {
        modules: ["Exoplating", "Astrolabe"],
        carriages: [BASE_CARRIAGE_NAME, "Cargo Carrier"],
        removedModules: [],
        removedCarriages: ["Greenhouse"],
        flux: 168,
      },
    });
  });

  it("cascades from carriage swap into a module overflow picker", () => {
    const state = outfit({
      engineTier: 1,
      carriages: [BASE_CARRIAGE_NAME, "Cargo Carrier"],
      modules: ["Exoplating", "Astrolabe", "Dimensional Map"],
    });
    // Replacing Cargo Carrier (3 slots) with Greenhouse (1 slot) shrinks capacity 4 -> 2.
    const afterCarriage = planYardInstall(state, ITEMS.green, LOOKUP, {
      removeCarriages: ["Cargo Carrier"],
    });
    expect(afterCarriage).toEqual({
      status: "choose-module",
      candidates: ["Exoplating", "Astrolabe", "Dimensional Map"],
      removeCount: 1,
    });
    const partial = planYardInstall(state, ITEMS.green, LOOKUP, {
      removeCarriages: ["Cargo Carrier"],
      removeModules: ["Astrolabe"],
    });
    expect(partial).toEqual({
      status: "ready",
      plan: {
        modules: ["Exoplating", "Dimensional Map"],
        carriages: [BASE_CARRIAGE_NAME, "Greenhouse"],
        removedModules: ["Astrolabe"],
        removedCarriages: ["Cargo Carrier"],
        flux: 164,
      },
    });
  });

  it("asks for multiple module removals when the new carriage loses more slots", () => {
    const state = outfit({
      engineTier: 1,
      carriages: [BASE_CARRIAGE_NAME, "Cargo Carrier"],
      modules: ["Exoplating", "Astrolabe", "Dimensional Map"],
      flux: 300,
    });
    // Buying a second carriage isn't possible at tier 1, so use trim after losing Cargo Carrier.
    const trim = planModuleTrim(state.modules, [BASE_CARRIAGE_NAME], LOOKUP);
    expect(trim).toEqual({
      status: "choose-module",
      candidates: ["Exoplating", "Astrolabe", "Dimensional Map"],
      removeCount: 2,
    });
    expect(planModuleTrim(state.modules, [BASE_CARRIAGE_NAME], LOOKUP, ["Exoplating"])).toEqual({
      status: "choose-module",
      candidates: ["Astrolabe", "Dimensional Map"],
      removeCount: 1,
    });
    expect(
      planModuleTrim(state.modules, [BASE_CARRIAGE_NAME], LOOKUP, ["Exoplating", "Astrolabe"]),
    ).toEqual({
      status: "ready",
      modules: ["Dimensional Map"],
      removedModules: ["Exoplating", "Astrolabe"],
    });
  });
});

describe("Voyage.buyYardItem plans and applies", () => {
  it("charges Flux only when the full plan is ready and removes chosen gear", () => {
    const voyage = makeVoyage();
    voyage.state.flux = 200;
    voyage.state.engineTier = 1;
    voyage.state.carriages = [BASE_CARRIAGE_NAME, "Greenhouse"];
    voyage.state.modules = ["Exoplating", "Astrolabe"];

    const pending = voyage.buyYardItem("cargo");
    expect(pending).toEqual({
      status: "needs-carriage-choice",
      item: ITEMS.cargo,
      candidates: ["Greenhouse"],
    });
    expect(voyage.state.flux).toBe(200);
    expect(voyage.state.carriages).toEqual([BASE_CARRIAGE_NAME, "Greenhouse"]);

    const afterRemove = voyage.buyYardItem("cargo", { removeCarriages: ["Greenhouse"] });
    expect(afterRemove).toEqual({
      status: "installed",
      item: ITEMS.cargo,
      removedModules: [],
      removedCarriages: ["Greenhouse"],
    });
    expect(voyage.state.carriages).toEqual([BASE_CARRIAGE_NAME, "Cargo Carrier"]);
    expect(voyage.state.flux).toBe(168);
  });

  it("cancelling a module overflow leaves state and Flux untouched", () => {
    const voyage = makeVoyage();
    voyage.state.flux = 50;
    voyage.state.modules = ["Astrolabe"];

    const pending = voyage.buyYardItem("exo");
    expect(pending).toEqual({
      status: "needs-module-choice",
      item: ITEMS.exo,
      candidates: ["Astrolabe"],
      removeCount: 1,
    });
    expect(voyage.state.modules).toEqual(["Astrolabe"]);
    expect(voyage.state.flux).toBe(50);

    const replaced = voyage.buyYardItem("exo", { removeModules: ["Astrolabe"] });
    expect(replaced).toEqual({
      status: "installed",
      item: ITEMS.exo,
      removedModules: ["Astrolabe"],
      removedCarriages: [],
    });
    expect(voyage.state.modules).toEqual(["Exoplating"]);
    expect(voyage.state.flux).toBe(26);
  });

  it("reports carriage-full at tier 0 and never installs the base carriage", () => {
    const voyage = makeVoyage();
    voyage.state.flux = 200;
    expect(voyage.buyYardItem("green")).toEqual({
      status: "unavailable",
      reason: "carriage-full",
    });
    expect(voyage.buyYardItem("conductor")).toEqual({
      status: "unavailable",
      reason: "owned",
    });
    expect(voyage.state.flux).toBe(200);
    expect(voyage.state.carriages).toEqual([BASE_CARRIAGE_NAME]);
  });

  it("boosts Fuel on jump for each installed Greenhouse and keeps the base carriage", () => {
    const voyage = makeVoyage();
    voyage.state.carriages = [BASE_CARRIAGE_NAME, "Greenhouse"];
    voyage.state.hull = CONFIG.MAX_HULL;
    const fuelBefore = voyage.state.fuel;
    const result = voyage.completeJump("hub", "Scrapyard Outpost");
    expect(result.greenhouseYield).toBe(CONFIG.GREENHOUSE_FUEL_YIELD);
    expect(voyage.state.fuel).toBeGreaterThanOrEqual(fuelBefore + CONFIG.GREENHOUSE_FUEL_YIELD);
    expect(voyage.state.carriages).toEqual([BASE_CARRIAGE_NAME, "Greenhouse"]);
  });
});

describe("Burner offers with the carriage roster", () => {
  it("offers plating, every module and every burnable carriage but not the base", () => {
    const state = makeState({
      hull: 10,
      modules: ["Exoplating"],
      carriages: [BASE_CARRIAGE_NAME, "Greenhouse", "Passenger Carriage"],
    });
    const rules = new DifficultyModule({
      presets: TEST_CONTENT.difficulties,
      config: CONFIG,
      baselineSectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
    }).rules("normal");
    const offers = resolveBurnerOffers({
      state,
      config: CONFIG,
      rules,
      yard: YARD.listYardItems(),
    });
    expect(offers.map((offer) => `${offer.kind}:${offer.itemName ?? "hull"}`)).toEqual([
      "plating:hull",
      "module:Exoplating",
      "carriage:Greenhouse",
      "carriage:Passenger Carriage",
    ]);
  });
});

describe("mission carriage requirements and protection", () => {
  function readyVoyage() {
    const voyage = makeVoyage();
    voyage.state.flux = 200;
    voyage.state.rep = 5;
    voyage.state.fuel = 20;
    voyage.state.hull = 20;
    voyage.state.engineTier = 2;
    return voyage;
  }

  it("rejects VIP Escort without Passenger Carriage and accepts it with one", () => {
    const voyage = readyVoyage();
    const mission = YARD.getMission("vip_escort")!;
    expect(mission.requiresCarriages).toEqual(["Passenger Carriage"]);
    expect(voyage.acceptMission(mission)).toEqual({
      ok: false,
      completed: false,
      reason: "carriage",
    });
    expect(voyage.buyYardItem("passenger").status).toBe("installed");
    expect(voyage.acceptMission(mission)).toMatchObject({ ok: true, completed: true });
  });

  it("blocks Passenger Carriage swap and burn while VIP Escort is active", () => {
    const voyage = readyVoyage();
    expect(voyage.buyYardItem("passenger").status).toBe("installed");
    expect(voyage.buyYardItem("green").status).toBe("installed");
    voyage.state.modules = ["Exoplating", "Astrolabe"];
    voyage.state.mission = {
      id: "vip_escort",
      label: "VIP Escort Contract",
      steps: ["res"],
      index: 0,
      rewardFlux: 4,
      rewardRep: 1,
    };
    expect(voyage.getProtectedCarriages()).toEqual(["Passenger Carriage"]);

    // A full rack (tier 2: 3 carriages) offers only the unprotected Greenhouse.
    const pending = voyage.buyYardItem("cargo");
    expect(pending).toMatchObject({
      status: "needs-carriage-choice",
      candidates: ["Greenhouse"],
    });
    // Direct API bypass of the protected carriage is rejected without charge.
    const beforeFlux = voyage.state.flux;
    expect(voyage.buyYardItem("cargo", { removeCarriages: ["Passenger Carriage"] })).toEqual({
      status: "unavailable",
      reason: "carriage-locked",
    });
    expect(voyage.state.flux).toBe(beforeFlux);
    expect(voyage.state.carriages).toEqual([
      BASE_CARRIAGE_NAME,
      "Passenger Carriage",
      "Greenhouse",
    ]);

    // Swapping another carriage is still allowed.
    expect(voyage.buyYardItem("cargo", { removeCarriages: ["Greenhouse"] })).toEqual({
      status: "installed",
      item: ITEMS.cargo,
      removedModules: [],
      removedCarriages: ["Greenhouse"],
    });
    expect(voyage.state.carriages).toEqual([
      BASE_CARRIAGE_NAME,
      "Passenger Carriage",
      "Cargo Carrier",
    ]);

    // Burner never offers the protected carriage, while modules remain offerable.
    voyage.state.fuel = 0;
    const offers = voyage.getBurnerOffers();
    expect(offers.some((offer) => offer.itemName === "Passenger Carriage")).toBe(false);
    expect(offers.some((offer) => offer.itemName === "Cargo Carrier")).toBe(true);
    expect(offers.some((offer) => offer.kind === "module")).toBe(true);
    expect(voyage.feedBurner("carriage", "Passenger Carriage")).toBeNull();
    expect(
      applyBurnerOffer(
        voyage.state,
        {
          kind: "carriage",
          itemName: "Passenger Carriage",
          hullCost: 0,
          fuel: 10,
        },
        YARD.listYardItems(),
        { protectedCarriages: voyage.getProtectedCarriages() },
      ),
    ).toEqual({
      status: "unavailable",
    });
    expect(voyage.state.carriages).toContain("Passenger Carriage");
  });

  it("returns to a protected-only rack without removable candidates", () => {
    const voyage = readyVoyage();
    voyage.state.engineTier = 1;
    expect(voyage.buyYardItem("passenger").status).toBe("installed");
    voyage.state.mission = {
      id: "vip_escort",
      label: "VIP Escort Contract",
      steps: ["res"],
      index: 0,
      rewardFlux: 4,
      rewardRep: 1,
    };
    expect(voyage.buyYardItem("green")).toEqual({
      status: "unavailable",
      reason: "carriage-locked",
    });
  });

  it("lifts protection when the active mission is cleared", () => {
    const voyage = readyVoyage();
    voyage.state.engineTier = 1;
    expect(voyage.buyYardItem("passenger").status).toBe("installed");
    voyage.state.mission = {
      id: "vip_escort",
      label: "VIP Escort Contract",
      steps: ["res"],
      index: 0,
      rewardFlux: 4,
      rewardRep: 1,
    };
    expect(voyage.buyYardItem("green")).toEqual({
      status: "unavailable",
      reason: "carriage-locked",
    });
    voyage.state.mission = null;
    expect(voyage.getProtectedCarriages()).toEqual([]);
    voyage.state.phase = "IDLE";
    voyage.state.fuel = 0;
    voyage.state.hull = 20;
    expect(voyage.getBurnerOffers().some((offer) => offer.itemName === "Passenger Carriage")).toBe(
      true,
    );
    expect(voyage.feedBurner("carriage", "Passenger Carriage")?.status).toBe("ready");
    expect(voyage.state.carriages).toEqual([BASE_CARRIAGE_NAME]);
    expect(voyage.buyYardItem("green").status).toBe("installed");
    expect(voyage.state.carriages).toEqual([BASE_CARRIAGE_NAME, "Greenhouse"]);
  });

  it("clears the active mission at the Hub and releases the protected carriage", () => {
    const voyage = readyVoyage();
    voyage.state.engineTier = 2;
    expect(voyage.buyYardItem("passenger").status).toBe("installed");
    voyage.state.mission = {
      id: "vip_escort",
      label: "VIP Escort Contract",
      steps: ["res"],
      index: 0,
      rewardFlux: 4,
      rewardRep: 1,
    };
    expect(voyage.getProtectedCarriages()).toEqual(["Passenger Carriage"]);
    voyage.completeJump("hub", "Scrapyard Outpost");
    expect(voyage.state.mission).toBeNull();
    expect(voyage.getProtectedCarriages()).toEqual([]);
  });
});
