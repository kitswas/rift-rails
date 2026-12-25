import { describe, expect, it } from "vitest";
import { applyBurnerOffer, isBurnerFeedKind, resolveBurnerOffers } from "../src/game/burner";
import type { BurnerContext } from "../src/game/burner";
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

  it("offers installed Module and Carriage with ceil(cost / divisor) Fuel", () => {
    const offers = resolveBurnerOffers(
      context({
        state: makeState({ hull: 1, module: "Exoplating", carriage: "Greenhouse" }),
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
        kind: "carriage",
        itemName: "Greenhouse",
        hullCost: 0,
        fuel: Math.ceil(36 / CONFIG.BURNER_PART_FUEL_DIVISOR),
      },
    ]);

    const divisor5: GameConfig = { ...CONFIG, BURNER_PART_FUEL_DIVISOR: 5 };
    const ceiled = resolveBurnerOffers(
      context({
        state: makeState({ hull: 1, module: "Exoplating" }),
        config: divisor5,
      }),
    );
    expect(ceiled[0]?.fuel).toBe(Math.ceil(24 / 5));

    const cheap = resolveBurnerOffers(
      context({ state: makeState({ hull: 1, module: "Astrolabe" }) }),
    );
    expect(cheap[0]?.fuel).toBe(Math.ceil(10 / 3));

    const tiny = resolveBurnerOffers(
      context({
        state: makeState({ hull: 1, module: "Astrolabe" }),
        config: { ...CONFIG, BURNER_PART_FUEL_DIVISOR: 1000 },
      }),
    );
    expect(tiny[0]?.fuel).toBe(1);
  });

  it('skips "None" and installed names missing from the yard', () => {
    expect(resolveBurnerOffers(context({ state: makeState({ hull: 1 }) }))).toEqual([]);
    expect(
      resolveBurnerOffers(
        context({
          state: makeState({ hull: 1, module: "Unknown Module", carriage: "Unknown Carriage" }),
        }),
      ),
    ).toEqual([]);
  });

  it("never offers Crew", () => {
    expect(
      resolveBurnerOffers(context({ state: makeState({ hull: 1, crew: "Orc Gunner" }) })),
    ).toEqual([]);
  });

  it("orders offers plating, module, carriage", () => {
    const offers = resolveBurnerOffers(
      context({
        state: makeState({ hull: 10, module: "Exoplating", carriage: "Greenhouse" }),
      }),
    );
    expect(offers.map((offer) => offer.kind)).toEqual(["plating", "module", "carriage"]);
  });
});

describe("applyBurnerOffer", () => {
  it("deducts Hull, adds Fuel and clears the burned part slot", () => {
    const platingState = makeState({ hull: 10, fuel: 1 });
    applyBurnerOffer(platingState, resolveBurnerOffers(context({ state: platingState }))[0]!);
    expect(platingState.hull).toBe(8);
    expect(platingState.fuel).toBe(5);

    const moduleState = makeState({ hull: 10, fuel: 1, module: "Exoplating" });
    const moduleOffer = resolveBurnerOffers(
      context({ state: moduleState, rules: rulesFor() }),
    ).find((offer) => offer.kind === "module")!;
    applyBurnerOffer(moduleState, moduleOffer);
    expect(moduleState.hull).toBe(10);
    expect(moduleState.module).toBe("None");
    expect(moduleState.fuel).toBe(1 + moduleOffer.fuel);

    const carriageState = makeState({ hull: 10, fuel: 1, carriage: "Greenhouse" });
    const carriageOffer = resolveBurnerOffers(context({ state: carriageState })).find(
      (offer) => offer.kind === "carriage",
    )!;
    applyBurnerOffer(carriageState, carriageOffer);
    expect(carriageState.hull).toBe(10);
    expect(carriageState.carriage).toBe("None");
    expect(carriageState.fuel).toBe(1 + carriageOffer.fuel);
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
      expect(fed?.kind).toBe("plating");
      expect(voyage.state.fuel).toBe(CONFIG.BURNER_PLATING_FUEL);
      expect(voyage.state.hull).toBe(CONFIG.MAX_HULL - CONFIG.BURNER_PLATING_HULL_COST);
    }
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
      voyage.state.module = "Astrolabe";
      expect(voyage.feedBurner("plating")).toBeNull();
      expect(voyage.feedBurner("module")).toBeNull();
      expect(voyage.state.fuel).toBe(0);
      expect(voyage.state.hull).toBe(CONFIG.MAX_HULL);
      expect(voyage.state.module).toBe("Astrolabe");
    }
  });

  it("refuses feeds while the standalone tutorial is in progress", () => {
    const voyage = makeVoyage();
    voyage.state.phase = "IDLE";
    voyage.state.module = "Astrolabe";
    voyage.state.tutorialInProgress = true;
    expect(voyage.feedBurner("plating")).toBeNull();
    expect(voyage.feedBurner("module")).toBeNull();
    expect(voyage.state.fuel).toBe(0);
    expect(voyage.state.module).toBe("Astrolabe");
  });
});

describe("isBurnerFeedKind", () => {
  it("accepts only the three Burner feed kinds", () => {
    expect(isBurnerFeedKind("plating")).toBe(true);
    expect(isBurnerFeedKind("module")).toBe(true);
    expect(isBurnerFeedKind("carriage")).toBe(true);
    expect(isBurnerFeedKind("crew")).toBe(false);
    expect(isBurnerFeedKind("desperate")).toBe(false);
    expect(isBurnerFeedKind(null)).toBe(false);
    expect(isBurnerFeedKind(1)).toBe(false);
  });
});
