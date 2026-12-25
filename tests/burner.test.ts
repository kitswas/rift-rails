import { describe, expect, it } from "vitest";
import { applyBurnerOffer, isBurnerFeedKind, resolveBurnerOffers } from "../src/game/outfitting";
import type { BurnerContext } from "../src/game/outfitting";
import { BASE_CARRIAGE_NAME, planYardInstall, yardLookup } from "../src/game/outfitting";
import { ConduitDeck } from "../src/game/conduit";
import { DifficultyModule } from "../src/game/difficulty";
import type { GameConfig } from "../src/game/types";
import { createInitialState } from "../src/game/voyage";
import { Voyage } from "../src/game/voyage";
import { TEST_CONTENT } from "./helpers/content";
import { contentRegistry } from "./helpers/contentRegistry";

const CONFIG = TEST_CONTENT.config;
const YARD = contentRegistry().listYardItems();

function rulesFor(delta = 0) {
  const module = new DifficultyModule({
    presets: {
      ...TEST_CONTENT.difficulties,
      normal: { ...TEST_CONTENT.difficulties.normal, burnerHullCostDelta: delta },
    },
    config: CONFIG,
    baselineSectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
  });
  return module.rules("normal");
}

function makeState(overrides: Partial<ReturnType<typeof createInitialState>> = {}) {
  return { ...createInitialState(CONFIG), ...overrides };
}

function context(overrides: Partial<BurnerContext> = {}): BurnerContext {
  return {
    state: makeState(),
    config: CONFIG,
    rules: rulesFor(),
    yard: YARD,
    ...overrides,
  };
}

describe("resolveBurnerOffers", () => {
  it("prices plating with the difficulty delta and yields Fuel", () => {
    expect(context({ state: makeState({ hull: 10 }) }).config).toBe(CONFIG);
    const offers = resolveBurnerOffers(context({ state: makeState({ hull: 10 }) }));
    expect(offers).toEqual([
      {
        kind: "plating",
        itemName: null,
        hullCost: CONFIG.BURNER_PLATING_HULL_COST,
        fuel: CONFIG.BURNER_PLATING_FUEL,
      },
    ]);

    const raised = resolveBurnerOffers(
      context({ state: makeState({ hull: 10 }), rules: rulesFor(3) }),
    );
    expect(raised[0]?.hullCost).toBe(CONFIG.BURNER_PLATING_HULL_COST + 3);

    const floored = resolveBurnerOffers(
      context({ state: makeState({ hull: 10 }), rules: rulesFor(-10) }),
    );
    expect(floored[0]?.hullCost).toBe(1);
  });

  it("gates plating strictly above its Hull cost so the last plates survive", () => {
    expect(
      resolveBurnerOffers(context({ state: makeState({ hull: CONFIG.BURNER_PLATING_HULL_COST }) })),
    ).toEqual([]);
    expect(
      resolveBurnerOffers(
        context({ state: makeState({ hull: CONFIG.BURNER_PLATING_HULL_COST + 1 }) }),
      ).map((offer) => offer.kind),
    ).toEqual(["plating"]);
  });

  it("offers every installed module and burnable carriage with ceil(cost / divisor) Fuel", () => {
    const offers = resolveBurnerOffers(
      context({
        state: makeState({
          hull: 1,
          modules: ["Exoplating", "Astrolabe"],
          carriages: [BASE_CARRIAGE_NAME, "Greenhouse", "Cargo Carrier"],
        }),
      }),
    );
    expect(offers).toEqual([
      {
        kind: "module",
        itemName: "Exoplating",
        hullCost: 0,
        fuel: Math.ceil(24 / CONFIG.BURNER_PART_FUEL_DIVISOR),
      },
      {
        kind: "module",
        itemName: "Astrolabe",
        hullCost: 0,
        fuel: Math.ceil(10 / CONFIG.BURNER_PART_FUEL_DIVISOR),
      },
      {
        kind: "carriage",
        itemName: "Greenhouse",
        hullCost: 0,
        fuel: Math.ceil(36 / CONFIG.BURNER_PART_FUEL_DIVISOR),
      },
      {
        kind: "carriage",
        itemName: "Cargo Carrier",
        hullCost: 0,
        fuel: Math.ceil(32 / CONFIG.BURNER_PART_FUEL_DIVISOR),
      },
    ]);

    const divisor5: GameConfig = { ...CONFIG, BURNER_PART_FUEL_DIVISOR: 5 };
    const ceiled = resolveBurnerOffers(
      context({
        state: makeState({ hull: 1, modules: ["Exoplating"], carriages: [BASE_CARRIAGE_NAME] }),
        config: divisor5,
      }),
    );
    expect(ceiled[0]?.fuel).toBe(Math.ceil(24 / 5));

    const cheap = resolveBurnerOffers(
      context({ state: makeState({ hull: 1, modules: ["Astrolabe"] }) }),
    );
    expect(cheap[0]?.fuel).toBe(Math.ceil(10 / 3));

    const tiny = resolveBurnerOffers(
      context({
        state: makeState({ hull: 1, modules: ["Astrolabe"] }),
        config: { ...CONFIG, BURNER_PART_FUEL_DIVISOR: 1000 },
      }),
    );
    expect(tiny[0]?.fuel).toBe(1);
  });

  it("skips base carriages and names missing from the yard", () => {
    expect(
      resolveBurnerOffers(context({ state: makeState({ hull: 1, modules: [], carriages: [] }) })),
    ).toEqual([]);
    expect(
      resolveBurnerOffers(
        context({
          state: makeState({
            hull: 1,
            modules: ["Unknown Module"],
            carriages: [BASE_CARRIAGE_NAME, "Unknown Carriage"],
          }),
        }),
      ),
    ).toEqual([]);
    expect(
      resolveBurnerOffers(
        context({
          state: makeState({ hull: 1, carriages: [BASE_CARRIAGE_NAME] }),
        }),
      ).filter((offer) => offer.kind === "carriage"),
    ).toEqual([]);
  });

  it("orders offers plating, then modules, then carriages", () => {
    const offers = resolveBurnerOffers(
      context({
        state: makeState({
          hull: 10,
          modules: ["Exoplating"],
          carriages: [BASE_CARRIAGE_NAME, "Greenhouse"],
        }),
      }),
    );
    expect(offers.map((offer) => offer.kind)).toEqual(["plating", "module", "carriage"]);
    expect(offers.map((offer) => offer.itemName)).toEqual([null, "Exoplating", "Greenhouse"]);
  });
});

describe("applyBurnerOffer", () => {
  it("deducts Hull, adds Fuel and removes the exact module or carriage", () => {
    const platingState = makeState({ hull: 10, fuel: 1 });
    expect(
      applyBurnerOffer(
        platingState,
        resolveBurnerOffers(context({ state: platingState }))[0]!,
        YARD,
      ),
    ).toEqual({ status: "ready", removedModules: [] });
    expect(platingState.hull).toBe(8);
    expect(platingState.fuel).toBe(5);

    const moduleState = makeState({
      hull: 10,
      fuel: 1,
      modules: ["Exoplating", "Astrolabe"],
    });
    const moduleOffer = resolveBurnerOffers(context({ state: moduleState })).find(
      (offer) => offer.kind === "module" && offer.itemName === "Astrolabe",
    )!;
    expect(applyBurnerOffer(moduleState, moduleOffer, YARD)).toEqual({
      status: "ready",
      removedModules: [],
    });
    expect(moduleState.modules).toEqual(["Exoplating"]);
    expect(moduleState.fuel).toBe(1 + moduleOffer.fuel);

    const carriageState = makeState({
      hull: 10,
      fuel: 1,
      modules: ["Exoplating"],
      carriages: [BASE_CARRIAGE_NAME, "Cargo Carrier"],
    });
    const carriageOffer = resolveBurnerOffers(context({ state: carriageState })).find(
      (offer) => offer.kind === "carriage",
    )!;
    expect(applyBurnerOffer(carriageState, carriageOffer, YARD)).toEqual({
      status: "ready",
      removedModules: [],
    });
    expect(carriageState.carriages).toEqual([BASE_CARRIAGE_NAME]);
    expect(carriageState.modules).toEqual(["Exoplating"]);
    expect(carriageState.fuel).toBe(1 + carriageOffer.fuel);
  });

  it("asks which modules to remove when a burned carriage orphans them", () => {
    const state = makeState({
      hull: 10,
      fuel: 0,
      modules: ["Exoplating", "Astrolabe"],
      carriages: [BASE_CARRIAGE_NAME, "Greenhouse"],
    });
    const offer = resolveBurnerOffers(context({ state })).find(
      (candidate) => candidate.kind === "carriage" && candidate.itemName === "Greenhouse",
    )!;
    expect(applyBurnerOffer(state, offer, YARD)).toEqual({
      status: "choose-module",
      candidates: ["Exoplating", "Astrolabe"],
      removeCount: 1,
    });
    expect(state.carriages).toEqual([BASE_CARRIAGE_NAME, "Greenhouse"]);
    expect(state.fuel).toBe(0);

    expect(applyBurnerOffer(state, offer, YARD, { removeModules: ["Astrolabe"] })).toEqual({
      status: "ready",
      removedModules: ["Astrolabe"],
    });
    expect(state.carriages).toEqual([BASE_CARRIAGE_NAME]);
    expect(state.modules).toEqual(["Exoplating"]);
    expect(state.fuel).toBe(offer.fuel);
  });

  it("never applies the protected base carriage offer", () => {
    const state = makeState({ hull: 10, fuel: 0 });
    const result = applyBurnerOffer(
      state,
      { kind: "carriage", itemName: BASE_CARRIAGE_NAME, hullCost: 0, fuel: 10 },
      YARD,
    );
    expect(result).toEqual({ status: "unavailable" });
    expect(state.carriages).toEqual([BASE_CARRIAGE_NAME]);
    expect(state.fuel).toBe(0);
  });
});

describe("Voyage.feedBurner phase and tutorial gates", () => {
  function makeVoyage(): Voyage {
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
    const voyage = new Voyage(contentRegistry(), CONFIG, conduit, difficulty, undefined, {
      random: () => 0.5,
    });
    voyage.resetState();
    voyage.state.hull = CONFIG.MAX_HULL;
    voyage.state.fuel = 0;
    return voyage;
  }

  it("feeds in IDLE and ENCOUNTER", () => {
    for (const phase of ["IDLE", "ENCOUNTER"]) {
      const voyage = makeVoyage();
      voyage.state.phase = phase;
      const fed = voyage.feedBurner("plating");
      expect(fed?.status).toBe("ready");
      expect(fed?.offer.kind).toBe("plating");
      expect(voyage.state.fuel).toBe(CONFIG.BURNER_PLATING_FUEL);
      expect(voyage.state.hull).toBe(CONFIG.MAX_HULL - CONFIG.BURNER_PLATING_HULL_COST);
    }
  });

  it("feeds a named part among several offers", () => {
    const voyage = makeVoyage();
    voyage.state.phase = "IDLE";
    voyage.state.modules = ["Astrolabe", "Exoplating"];
    const fed = voyage.feedBurner("module", "Exoplating");
    expect(fed?.status).toBe("ready");
    expect(voyage.state.modules).toEqual(["Astrolabe"]);
  });

  it("refuses every phase outside IDLE/ENCOUNTER", () => {
    for (const phase of [
      "START",
      "NAVIGATING",
      "JUMPING",
      "DIALOGUE",
      "DEAD",
      "STRANDED",
      "YARD_ROOT",
      "YARD_CATEGORY",
      "MISSION_BOARD",
    ]) {
      const voyage = makeVoyage();
      voyage.state.phase = phase;
      voyage.state.modules = ["Astrolabe"];
      expect(voyage.feedBurner("plating")).toBeNull();
      expect(voyage.feedBurner("module")).toBeNull();
      expect(voyage.state.fuel).toBe(0);
      expect(voyage.state.hull).toBe(CONFIG.MAX_HULL);
      expect(voyage.state.modules).toEqual(["Astrolabe"]);
    }
  });

  it("refuses feeds while the standalone tutorial is in progress", () => {
    const voyage = makeVoyage();
    voyage.state.phase = "IDLE";
    voyage.state.modules = ["Astrolabe"];
    voyage.state.tutorialInProgress = true;
    expect(voyage.feedBurner("plating")).toBeNull();
    expect(voyage.feedBurner("module")).toBeNull();
    expect(voyage.state.fuel).toBe(0);
    expect(voyage.state.modules).toEqual(["Astrolabe"]);
  });

  it("never offers the protected base carriage by name", () => {
    const voyage = makeVoyage();
    voyage.state.phase = "IDLE";
    expect(voyage.feedBurner("carriage", BASE_CARRIAGE_NAME)).toBeNull();
    expect(voyage.state.fuel).toBe(0);
  });

  it("treats Burner offers as survival only where they can be fed", () => {
    // Offers exist (plating: Hull 10 > cost 2) but the tutorial refuses feeds.
    const tutorial = makeVoyage();
    tutorial.state.hull = 10;
    tutorial.state.fuel = 0;
    tutorial.state.energy = 0;
    tutorial.state.phase = "IDLE";
    tutorial.state.tutorialInProgress = true;
    expect(tutorial.getBurnerOffers().length).toBeGreaterThan(0);
    expect(tutorial.canSurvive()).toBe(false);
    expect(tutorial.evaluateSurvival()).toBe("STRANDED");

    // Non-tutorial IDLE with the same offers survives by feeding the Burner.
    const idle = makeVoyage();
    idle.state.hull = 10;
    idle.state.fuel = 0;
    idle.state.energy = 0;
    idle.state.phase = "IDLE";
    expect(idle.canSurvive()).toBe(true);
    expect(idle.evaluateSurvival()).toBeNull();

    // ENCOUNTER (where YARD/MISSION_BOARD exits land) also counts the offers.
    idle.state.phase = "ENCOUNTER";
    expect(idle.canSurvive()).toBe(true);
  });
});

describe("isBurnerFeedKind", () => {
  it("accepts only the three Burner feed kinds", () => {
    expect(isBurnerFeedKind("plating")).toBe(true);
    expect(isBurnerFeedKind("module")).toBe(true);
    expect(isBurnerFeedKind("carriage")).toBe(true);
    expect(isBurnerFeedKind("unknown")).toBe(false);
    expect(isBurnerFeedKind("desperate")).toBe(false);
    expect(isBurnerFeedKind(null)).toBe(false);
    expect(isBurnerFeedKind(1)).toBe(false);
  });
});

describe("yardLookup and planYardInstall input checks", () => {
  it("rejects duplicate or unaffordable items without charging", () => {
    const lookup = yardLookup(YARD);
    const astro = contentRegistry().getYardItem("astro")!;
    const state = {
      engineTier: 0,
      modules: ["Astrolabe"],
      carriages: [BASE_CARRIAGE_NAME],
      flux: 100,
    };
    expect(planYardInstall(state, astro, lookup)).toEqual({
      status: "unavailable",
      reason: "owned",
    });
    const exo = contentRegistry().getYardItem("exo")!;
    expect(planYardInstall({ ...state, modules: [], flux: exo.cost - 1 }, exo, lookup)).toEqual({
      status: "unavailable",
      reason: "flux",
    });
  });
});
