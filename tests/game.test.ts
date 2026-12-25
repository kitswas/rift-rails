import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import { contentRegistry } from "./helpers/contentRegistry";
import { Voyage } from "../src/game/voyage";
import type { VoyageHooks } from "../src/game/voyage";
import type { MissionDefinition } from "../src/game/types";
import { RequestDeck } from "../src/game/requests";
import type { ChapterSummary, JournalPage } from "../src/game/requests";
import { MAX_JOURNAL_PAGES } from "../src/game/policy";

// Voyage core with an injected registry (cherry-picked from try/svelte
// tests/game.test.ts, which used the VoyageSession singleton instead).
function makeVoyage(hooks: VoyageHooks = {}) {
  const registry = contentRegistry();
  const config = TEST_CONTENT.config;
  const conduit = new ConduitDeck({
    runway: TEST_CONTENT.runway,
    sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
    waypointHubInterval: config.WAYPOINT_HUB_INTERVAL,
    adjectives: TEST_CONTENT.procedural.adjectives,
    nouns: TEST_CONTENT.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  const voyage = new Voyage(
    registry,
    config,
    conduit,
    new DifficultyModule({ presets: TEST_CONTENT.difficulties, config }),
    undefined,
    hooks,
  );
  return { registry, voyage };
}

function mission(
  overrides: Partial<MissionDefinition> & Pick<MissionDefinition, "id" | "steps">,
): MissionDefinition {
  return {
    label: overrides.id,
    desc: "",
    repReq: 0,
    costFuel: 0,
    rewardFlux: 0,
    rewardRep: 0,
    ...overrides,
  };
}

describe("conduit plugin node names", () => {
  it("uses a registered plugin node label when no procedural nouns exist", () => {
    const conduit = new ConduitDeck({
      runway: TEST_CONTENT.runway,
      sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
      waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
      adjectives: TEST_CONTENT.procedural.adjectives,
      nouns: TEST_CONTENT.procedural.nouns,
      getNodeLabel: (id) => (id === "plugin:yard" ? "Salvage Yard" : undefined),
      random: () => 0.5,
    });

    expect(conduit.generateDimensionForId("plugin:yard")).toEqual({
      id: "plugin:yard",
      name: "Salvage Yard",
    });
  });

  it("filters removed plugin nodes from the bag and never selects them", () => {
    const conduit = new ConduitDeck({
      runway: [],
      sectorPoolCounts: {},
      waypointHubInterval: 10,
      adjectives: [],
      nouns: {},
    });
    conduit.init(["removed:one", "another:one", "removed:two", "res"]);

    conduit.removePluginNodes("removed");

    expect(conduit.serialize()).toEqual(["another:one", "res"]);
    expect(conduit.resolveNextNodeId(1)).not.toMatch(/^removed:/);
  });

  it("keeps an explicitly saved empty bag instead of reshuffling", () => {
    const conduit = new ConduitDeck({
      runway: [],
      sectorPoolCounts: { res: 1 },
      waypointHubInterval: 10,
      adjectives: [],
      nouns: {},
      random: () => 0.5,
    });

    conduit.init([]);

    expect(conduit.serialize()).toEqual([]);
  });
});

describe("conduit place names", () => {
  function makeConduit(): ConduitDeck {
    return new ConduitDeck({
      runway: TEST_CONTENT.runway,
      sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
      waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
      adjectives: TEST_CONTENT.procedural.adjectives,
      nouns: TEST_CONTENT.procedural.nouns,
      random: () => 0.5,
    });
  }

  it("pins the opening runway's final hub noun to Sanctuary", () => {
    const [wp5] = makeConduit().getTrajectories(4, false);
    expect(wp5?.id).toBe("hub");
    expect(wp5?.name).toMatch(/^[A-Za-z]+ Sanctuary$/);

    // Only the opening runway's hub is pinned; later waypoint hubs stay random.
    const [wp10] = makeConduit().getTrajectories(9, false);
    expect(wp10?.id).toBe("hub");
    expect(wp10?.name).not.toMatch(/ Sanctuary$/);
  });
});

describe("voyage quotes and settlement", () => {
  it("keeps deep hunt affordable without an engine upgrade", () => {
    const { voyage } = makeVoyage();
    voyage.state.weaponTier = TEST_CONTENT.config.HUNT_DEEP_WPN_REQ;

    expect(voyage.state.energy).toBe(TEST_CONTENT.config.START_ENERGY);
    expect(voyage.getQuote("hunt_deep").available).toBe(true);
  });

  it("executes deep hunt once the weapon requirement is met", () => {
    const { voyage } = makeVoyage();
    voyage.state.weaponTier = TEST_CONTENT.config.HUNT_DEEP_WPN_REQ;
    const result = voyage.settleQuote(voyage.getQuote("hunt_deep"));
    expect(result.isMenu).toBe(false);
    if (result.isMenu) throw new Error("unexpected menu result");
    expect(result.success).toBe(true);
  });

  it("consumes energy and produces flux", () => {
    const { voyage } = makeVoyage();
    const before = { energy: voyage.state.energy, flux: voyage.state.flux };
    const result = voyage.settleQuote(voyage.getQuote("res_harvest"));
    expect(result.isMenu).toBe(false);
    if (result.isMenu) throw new Error("unexpected menu result");
    expect(result.success).toBe(true);
    expect(voyage.state.energy).toBe(before.energy - TEST_CONTENT.config.RES_HARVEST_ENERGY);
    expect(voyage.state.flux).toBe(before.flux + TEST_CONTENT.config.RES_HARVEST_FLUX);
  });

  it("returns failure for unknown action ids", () => {
    const { voyage } = makeVoyage();
    expect(voyage.settleQuote(voyage.getQuote("no_such_action"))).toEqual({
      isMenu: false,
      success: false,
    });
  });

  it("returns menu target for menu actions", () => {
    const { voyage } = makeVoyage();
    expect(voyage.settleQuote(voyage.getQuote("hub_yard"))).toEqual({
      isMenu: true,
      menuTarget: "YARD_ROOT",
    });
    expect(voyage.settleQuote(voyage.getQuote("hub_mission"))).toEqual({
      isMenu: true,
      menuTarget: "MISSION_BOARD",
    });
  });

  it("executes plugin-registered actions from the injected registry", () => {
    const { registry, voyage } = makeVoyage();
    registry.registerAction("smuggle_fuel", {
      label: "Smuggle Fuel",
      requires: {},
      consumes: [{ res: "flux", amount: () => 10 }],
      produces: [{ res: "fuel", amount: () => 15 }],
      logSuccess: "Smuggled 15 fuel.",
    });
    voyage.state.flux = 10;
    const beforeFuel = voyage.state.fuel;
    const result = voyage.settleQuote(voyage.getQuote("smuggle_fuel"));
    expect(result.isMenu).toBe(false);
    if (result.isMenu) throw new Error("unexpected menu result");
    expect(result.success).toBe(true);
    expect(voyage.state.flux).toBe(0);
    expect(voyage.state.fuel).toBe(beforeFuel + 15);
  });
});

describe("hub layout", () => {
  it("serves contracts from the mission board, not the hub menu", () => {
    const actions = TEST_CONTENT.nodes["hub"]?.actions ?? [];
    expect(actions).toContain("hub_mission");
    expect(actions).not.toContain("hub_quest_easy");
  });

  it("never lets an instant contract convert into more Fuel than it cost", () => {
    const c = TEST_CONTENT.config;
    // Worst case for the house: refuelling at max Engine tier.
    const refuelPerFlux =
      ((c.TRAVEL_BASE_FUEL_COST + c.MAX_TIER * c.TRAVEL_TIER_MULT) * c.HUB_FUEL_JUMPS_RESTORED) /
      (c.HUB_FUEL_BASE_COST + c.MAX_TIER * c.HUB_FUEL_TIER_COST);
    for (const item of Object.values(TEST_CONTENT.missions)) {
      if (item.steps.length > 0) continue;
      expect(item.rewardFlux).toBeLessThanOrEqual(item.costFuel * refuelPerFlux);
    }
  });
});

describe("flat costs", () => {
  it("hull costs stay flat however deep the run gets", () => {
    const { voyage } = makeVoyage();
    const shallow = voyage.getQuote("res_drill").costs;
    voyage.state.jumpCount = 99;
    voyage.state.dimId = "res";

    expect(voyage.getQuote("res_drill").costs).toEqual(shallow);
  });
});

describe("voyage canSurvive", () => {
  it("is true when fuel covers travel", () => {
    const { voyage } = makeVoyage();
    expect(voyage.canSurvive()).toBe(true);
  });

  it("is false when dead", () => {
    const { voyage } = makeVoyage();
    voyage.state.hull = TEST_CONTENT.config.DEATH_HULL_THRESHOLD;
    expect(voyage.canSurvive()).toBe(false);
  });

  it("is false when stranded (low hull, no fuel, START phase)", () => {
    const { voyage } = makeVoyage();
    voyage.state.hull = 1; // > DEATH threshold, <= BURNER_PLATING_HULL_COST
    voyage.state.fuel = 0;
    expect(voyage.state.phase).toBe("START");
    expect(voyage.canSurvive()).toBe(false);
  });

  it("is true when idle with enough energy to explore", () => {
    const { voyage } = makeVoyage();
    voyage.state.hull = 1; // too low to scrap plating: only Survey can save it
    voyage.state.fuel = 0;
    voyage.setPhase("IDLE");
    expect(voyage.state.energy).toBeGreaterThanOrEqual(1); // hub exploreCost
    expect(voyage.canSurvive()).toBe(true);
  });
});

describe("voyage evictPlugin", () => {
  it("resets navigation when the current Realm belongs to the plugin", () => {
    const { voyage } = makeVoyage();
    voyage.state.dimId = "enabled:sector";
    voyage.state.dimName = "Enabled Sector";
    voyage.state.isSurveyed = true;
    voyage.state.targetDimId = "enabled:next";
    voyage.state.targetDimName = "Next Sector";
    voyage.state.navChoices = [{ id: "enabled:next", name: "Next Sector", returnId: null }];

    expect(voyage.evictPlugin("enabled")).toBe(true);
    expect(voyage.getSnapshot()).toMatchObject({
      dimId: "hub",
      dimName: "Scrapyard Outpost",
      isSurveyed: false,
      targetDimId: null,
      targetDimName: null,
      navChoices: [],
    });
  });

  it("leaves the voyage alone when another plugin owns the Realm", () => {
    const { voyage } = makeVoyage();
    voyage.state.dimId = "enabled:sector";

    expect(voyage.evictPlugin("other")).toBe(false);
    expect(voyage.state.dimId).toBe("enabled:sector");
  });

  it("drops a mission route that steps through the removed plugin", () => {
    const { voyage } = makeVoyage();
    voyage.acceptMission(
      mission({ id: "m1", label: "Plugin Run", steps: ["enabled:sector", "hunt"], rewardFlux: 10 }),
    );

    expect(voyage.evictPlugin("enabled")).toBe(false);
    expect(voyage.state.mission).toBeNull();
  });
});

describe("mission routes", () => {
  it("keeps the opening runway ahead of a mission route", () => {
    const { voyage } = makeVoyage();
    voyage.acceptMission(
      mission({ id: "m1", label: "Runway Guard", steps: ["maze", "maze", "maze", "maze"] }),
    );

    const travel = voyage.initiateTravel();
    expect(travel).not.toBeNull();
    if (!travel || travel.isNavigating) throw new Error("expected a direct jump");
    // The tutorial narrates the runway nodes; a mission may not replace them.
    expect(travel.targetDimId).toBe(TEST_CONTENT.runway[1]);
    expect(voyage.nextRouteNode()).toBe("maze");
  });

  it("exposes board missions through the registry", () => {
    const { registry } = makeVoyage();
    expect(registry.getMission("supply_run")?.rewardFlux).toBe(8);
    expect(registry.getMission("vip_escort")?.repReq).toBe(2);
    // Instant contracts sit at the front of the Reputation ladder.
    expect(
      registry
        .listMissions()
        .filter((item) => item.steps.length === 0)
        .map((item) => item.repReq),
    ).toEqual([0, 2]);
  });

  it("walks the fixed steps and pays the reward at the hub", () => {
    const { voyage } = makeVoyage();
    expect(
      voyage.acceptMission(
        mission({
          id: "m1",
          label: "Supply Run",
          steps: ["hunt", "res", "hub"],
          rewardFlux: 8,
          rewardRep: 1,
        }),
      ).ok,
    ).toBe(true);
    expect(voyage.acceptMission(mission({ id: "m2", steps: ["hub"] })).ok).toBe(false);
    // Past the opening runway, where fixed tutorial nodes no longer win.
    voyage.state.jumpCount = TEST_CONTENT.runway.length + 1;

    const step = (target: string): void => {
      expect(voyage.nextRouteNode()).toBe(target);
      const travel = voyage.initiateTravel();
      expect(travel).not.toBeNull();
      if (!travel || travel.isNavigating) throw new Error("expected a direct route jump");
      expect(travel.targetDimId).toBe(target);
      voyage.completeJump(target, target);
    };

    step("hunt");
    step("res");
    const fluxBefore = voyage.state.flux;
    expect(voyage.nextRouteNode()).toBe("hub");
    const travel = voyage.initiateTravel();
    expect(travel).not.toBeNull();
    if (!travel || travel.isNavigating) throw new Error("expected a direct route jump");
    const result = voyage.completeJump("hub", "Scrapyard Outpost");

    expect(result.missionComplete?.id).toBe("m1");
    expect(voyage.state.mission).toBeNull();
    expect(voyage.state.flux).toBe(fluxBefore + 8);
    expect(voyage.state.rep).toBe(1);
  });

  it("completes the Corvus escort route at the Sanctuary hub and lists it once", () => {
    const completed: string[] = [];
    const { voyage } = makeVoyage({
      onMissionComplete: (mission) => completed.push(mission.id),
    });
    expect(
      voyage.acceptMission(
        mission({
          id: "corvus-tutorial:escort-corvus",
          label: "Escort Master Corvus",
          steps: ["res", "res", "hunt"],
          rewardFlux: 10,
          rewardRep: 1,
          once: true,
        }),
      ).ok,
    ).toBe(true);

    // The escort walks the fixed runway: res, res, hunt, then the hub pays.
    voyage.completeJump("res", "Res One");
    voyage.completeJump("res", "Res Two");
    voyage.completeJump("hunt", "Wilds");
    const result = voyage.completeJump("hub", "Sanctuary");

    expect(result.missionComplete?.id).toBe("corvus-tutorial:escort-corvus");
    expect(voyage.state.flux).toBe(10);
    expect(voyage.state.rep).toBe(1);
    expect(voyage.state.completedMissions).toEqual(["corvus-tutorial:escort-corvus"]);
    expect(completed).toEqual(["corvus-tutorial:escort-corvus"]);
    expect(
      voyage.acceptMission(
        mission({ id: "corvus-tutorial:escort-corvus", steps: ["res"], once: true }),
      ),
    ).toMatchObject({ ok: false, reason: "done" });
  });

  it("abandons an unfinished route at the hub without paying", () => {
    const { voyage } = makeVoyage();
    voyage.acceptMission(
      mission({
        id: "m1",
        label: "Supply Run",
        steps: ["hunt", "res", "maze", "hub"],
        rewardFlux: 8,
        rewardRep: 1,
      }),
    );
    const result = voyage.completeJump("hub", "Scrapyard Outpost");

    expect(result.missionComplete).toBeNull();
    expect(result.missionAbandoned).toEqual({ id: "m1", label: "Supply Run" });
    expect(voyage.state.mission).toBeNull();
    expect(voyage.state.flux).toBe(0);
    expect(voyage.state.rep).toBe(0);
  });
});

describe("voyage serialize", () => {
  it("preserves saved plugin nodes that are registered before loadState", () => {
    const { registry, voyage } = makeVoyage();
    registry.registerNode("enabled:sector", {
      id: "enabled:sector",
      label: "Enabled Sector",
      desc: "A rehydrated plugin node.",
      exploreCost: 1,
      isHub: false,
      actions: [],
    });
    const saved = voyage.serialize();
    saved.dimId = "enabled:sector";
    saved.dimName = "Custom Saved Name";
    saved.isSurveyed = true;
    saved.sectorBag = ["enabled:sector", "removed:sector"];

    voyage.loadState(saved);

    expect(voyage.getSnapshot()).toMatchObject({
      dimId: "enabled:sector",
      dimName: "Custom Saved Name",
      isSurveyed: true,
    });
    expect(voyage.serialize().sectorBag).toEqual(["enabled:sector"]);
  });

  it("falls back from missing plugin dimensions and filters stale saved sector ids", () => {
    const { voyage } = makeVoyage();
    const saved = voyage.serialize();
    saved.dimId = "missing-plugin:sector";
    saved.dimName = "Lost Sector";
    saved.isSurveyed = true;
    saved.sectorBag = ["res", "missing-plugin:sector", "missing-plugin:next"];

    voyage.loadState(saved);

    expect(voyage.getSnapshot()).toMatchObject({
      dimId: "hub",
      dimName: "Scrapyard Outpost",
      isSurveyed: false,
    });
    expect(voyage.serialize().sectorBag).toEqual(["res"]);
  });

  it("round-trips serialize and loadState without changing hull", () => {
    const { voyage } = makeVoyage();
    voyage.markCutsceneSeen("some-plugin:scene");
    const before = voyage.serialize();
    voyage.loadState(JSON.parse(JSON.stringify(before)) as typeof before);
    const after = voyage.serialize();
    expect(after.hull).toBe(before.hull);
    expect(after.seenCutscenes).toEqual(before.seenCutscenes);
  });

  it("drops a saved corvus escort mission on loadState but keeps other missions", () => {
    const { voyage } = makeVoyage();
    const saved = voyage.serialize();
    saved.mission = {
      id: "corvus-tutorial:escort-corvus",
      label: "Escort Master Corvus",
      steps: ["res", "res", "hunt"],
      index: 1,
      rewardFlux: 6,
      rewardRep: 1,
      once: true,
    };
    voyage.loadState(saved);
    expect(voyage.state.mission).toBeNull();

    const saved2 = voyage.serialize();
    saved2.mission = {
      id: "supply_run",
      label: "Supply Run",
      steps: ["res"],
      index: 0,
      rewardFlux: 4,
      rewardRep: 1,
    };
    voyage.loadState(saved2);
    expect(voyage.state.mission?.id).toBe("supply_run");
  });

  it("emits onYardPurchase on a successful buy", () => {
    const { voyage } = makeVoyage();
    const seen: string[] = [];
    voyage.hooks.onYardPurchase = (itemKey) => seen.push(itemKey);
    voyage.state.flux = 10;
    expect(voyage.buyYardItem("astro").status).toBe("installed");
    expect(seen).toEqual(["astro"]);
    expect(voyage.state.modules).toEqual(["Astrolabe"]);
  });

  it("refuses an already-owned yard item without charging Flux again", () => {
    const { voyage } = makeVoyage();
    voyage.state.flux = 50;
    expect(voyage.buyYardItem("astro").status).toBe("installed");
    const spent = voyage.state.flux;
    expect(voyage.buyYardItem("astro")).toEqual({ status: "unavailable", reason: "owned" });
    expect(voyage.state.flux).toBe(spent);
  });

  it("round-trips every persisted field through the save codec", () => {
    const { voyage } = makeVoyage();
    voyage.state.hull = 12;
    voyage.state.fuel = 7;
    voyage.state.engineTier = 1;
    voyage.state.modules = ["Repair Rig"];
    voyage.state.isSurveyed = true;
    voyage.state.storyProgress = {
      "plugin:story": { status: "active", nodeId: "signal", waiting: false, trace: [] },
    };
    voyage.state.pluginState = { plugin: { melts: 2 } };
    voyage.state.difficulty = "hard";
    voyage.state.completedMissions = ["corvus-tutorial:escort-corvus"];
    expect(
      voyage.acceptMission(
        mission({
          id: "m1",
          label: "Supply Run",
          steps: ["hunt", "res"],
          rewardFlux: 8,
          rewardRep: 1,
        }),
      ).ok,
    ).toBe(true);
    const saved = voyage.serialize();

    voyage.loadState(JSON.parse(JSON.stringify(saved)) as typeof saved);

    expect(voyage.serialize()).toEqual(saved);
  });

  it("drops a saved route with any unresolvable step instead of truncating it", () => {
    const { voyage } = makeVoyage();
    voyage.acceptMission(
      mission({ id: "m1", label: "Supply Run", steps: ["hunt", "res"], rewardFlux: 8 }),
    );
    voyage.completeJump("hunt", "Wilds");
    const saved = voyage.serialize();
    saved.mission = {
      id: "m1",
      label: "Supply Run",
      steps: ["hunt", "missing-plugin:sector"],
      index: 1,
      rewardFlux: 8,
      rewardRep: 0,
    };

    voyage.loadState(JSON.parse(JSON.stringify(saved)) as typeof saved);

    // Truncating to ["hunt"] at index 1 would pay at the next hub for a
    // step that was never walked; the whole route must drop instead.
    expect(voyage.getSnapshot().mission).toBeNull();
  });

  it("stores the final cutscene in the seen list", () => {
    const { voyage } = makeVoyage();
    voyage.markCutsceneSeen("some-plugin:scene");
    expect(voyage.getSnapshot().seenCutscenes).toContain("some-plugin:scene");
  });

  it("preserves legacy saves containing the old final cutscene id", () => {
    const { voyage } = makeVoyage();
    voyage.markCutsceneSeen("wp5");
    expect(voyage.getSnapshot().seenCutscenes).toContain("wp5");
  });
});

describe("voyage Realm Request integration", () => {
  it("draws a request and chapter on non-Hub arrival and persists the chapter across stops", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("hunt", "Wilds");

    const first = voyage.getSnapshot();
    expect(first.realmRequest).toMatchObject({
      nodeId: "hunt",
      problemTag: "beasts",
      targetActionId: "hunt_solitary",
      trait: "solitude",
      direct: true,
      status: "open",
      step: 1,
    });
    expect(first.chapter).toEqual({
      problemTag: "beasts",
      step: 1,
      resolved: 0,
      lastActorKey: null,
      lastTargetKey: null,
    });

    voyage.completeJump("res", "Supply Site");
    const second = voyage.getSnapshot();
    expect(second.realmRequest?.nodeId).toBe("res");
    expect(second.realmRequest?.status).toBe("open");
    expect(second.chapter).toEqual({
      problemTag: "beasts",
      step: 2,
      resolved: 0,
      lastActorKey: null,
      lastTargetKey: null,
    });
  });

  it("deep-clones nested request and chapter in getSnapshot", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("hunt", "Wilds");
    const snap = voyage.getSnapshot();
    if (!snap.realmRequest || !snap.chapter) throw new Error("expected request and chapter");
    snap.realmRequest.status = "resolved";
    snap.realmRequest.trait = "mutated";
    snap.chapter.step = 99;
    expect(voyage.state.realmRequest?.status).toBe("open");
    expect(voyage.state.realmRequest?.trait).toBe("solitude");
    expect(voyage.state.chapter?.step).toBe(1);
  });

  it("resolves a matching successful action, logs the trait and closes the chapter at the Hub", () => {
    const closed: Array<{ problemTag: string; stepsTotal: number; stepsResolved: number }> = [];
    const { voyage } = makeVoyage({
      random: () => 0,
      onChapterClose: (summary) => closed.push(summary),
    });
    voyage.completeJump("hunt", "Wilds");

    const quote = voyage.getQuote("hunt_solitary");
    expect(quote.fit).toEqual({ kind: "match" });
    const settled = voyage.settleQuote(quote);
    if (settled.isMenu) throw new Error("expected action settlement");
    expect(settled.success).toBe(true);
    expect(settled.logText).toContain("Request met: solitude.");
    expect(voyage.state.realmRequest?.status).toBe("resolved");
    expect(voyage.state.chapter?.resolved).toBe(1);

    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    expect(closed).toEqual([
      {
        problemTag: "beasts",
        stepsTotal: 1,
        stepsResolved: 1,
        lastNodeId: "hunt",
        lastTrait: "solitude",
      },
    ]);
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
    expect(voyage.serialize().realmRequest).toBeNull();
    expect(voyage.serialize().chapter).toBeNull();
  });

  it("leaves the request open on a successful mismatch and logs the unmet trait", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("res", "Supply Site");
    const request = voyage.state.realmRequest;
    if (!request) throw new Error("expected request");
    const otherAction = request.targetActionId === "res_siphon" ? "res_harvest" : "res_siphon";

    const quote = voyage.getQuote(otherAction);
    expect(quote.fit).toEqual({ kind: "mismatch", trait: request.trait });
    const settled = voyage.settleQuote(quote);
    if (settled.isMenu) throw new Error("expected action settlement");
    expect(settled.success).toBe(true);
    expect(settled.logText).toContain(`Request unmet: ${request.trait}.`);
    expect(voyage.state.realmRequest?.status).toBe("open");
    expect(voyage.state.chapter?.resolved).toBe(0);
  });

  it("never resolves on a failed action and omits request lines from the fail log", () => {
    const { voyage } = makeVoyage({ random: () => 0.999 });
    voyage.completeJump("hunt", "Wilds");
    const quote = voyage.getQuote("hunt_solitary");
    expect(quote.fit).toEqual({ kind: "match" });
    const settled = voyage.settleQuote(quote);
    if (settled.isMenu) throw new Error("expected action settlement");
    expect(settled.success).toBe(false);
    expect(settled.logText ?? "").not.toContain("Request met");
    expect(settled.logText ?? "").not.toContain("Request unmet");
    expect(voyage.state.realmRequest?.status).toBe("open");
    expect(voyage.state.chapter?.resolved).toBe(0);
  });

  it("omits the fit annotation when no request is open", () => {
    const { voyage } = makeVoyage();
    expect(voyage.getQuote("hunt_solitary").fit).toBeUndefined();
  });

  it("suppresses draws and Hub close during the standalone tutorial voyage", () => {
    const closed: unknown[] = [];
    const { voyage } = makeVoyage({ onChapterClose: (summary) => closed.push(summary) });
    voyage.setTutorialInProgress(true);
    voyage.completeJump("hunt", "Wilds");
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();

    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Sanctuary");
    expect(closed).toEqual([]);
    expect(voyage.state.chapter).toBeNull();
  });

  it("drops a pre-existing chapter without closing when tutorial mode is active", () => {
    const closed: unknown[] = [];
    const { voyage } = makeVoyage({ onChapterClose: (summary) => closed.push(summary) });
    voyage.completeJump("hunt", "Wilds");
    expect(voyage.state.chapter).not.toBeNull();
    voyage.setTutorialInProgress(true);
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Sanctuary");
    expect(closed).toEqual([]);
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
  });

  it("gives DEAD precedence over the Hub chapter close", () => {
    const closed: unknown[] = [];
    const { voyage } = makeVoyage({ onChapterClose: (summary) => closed.push(summary) });
    voyage.completeJump("hunt", "Wilds");
    const requestBefore = structuredClone(voyage.state.realmRequest);
    voyage.state.hull = 0;
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    expect(closed).toEqual([]);
    expect(voyage.state.realmRequest).toEqual(requestBefore);
    expect(voyage.state.chapter).not.toBeNull();
  });

  it("gives STRANDED precedence over the Hub chapter close", () => {
    const closed: unknown[] = [];
    const { registry, voyage } = makeVoyage({ onChapterClose: (summary) => closed.push(summary) });
    registry.registerNode("test-hub", {
      id: "test-hub",
      label: "Test Hub",
      desc: "",
      exploreCost: 5,
      isHub: true,
      actions: [],
    });
    voyage.completeJump("hunt", "Wilds");
    voyage.state.hull = 1;
    voyage.state.fuel = 0;
    voyage.completeJump("test-hub", "Test Hub");
    expect(closed).toEqual([]);
    expect(voyage.state.chapter).not.toBeNull();
  });

  it("clears request and chapter when a plugin owning the current Realm is evicted", () => {
    const { registry, voyage } = makeVoyage();
    registry.registerNode("enabled:sector", {
      id: "enabled:sector",
      label: "Enabled Sector",
      desc: "",
      exploreCost: 1,
      isHub: false,
      actions: ["hunt_solitary"],
    });
    voyage.completeJump("enabled:sector", "Enabled Sector");
    expect(voyage.state.realmRequest).not.toBeNull();
    expect(voyage.state.chapter).not.toBeNull();
    expect(voyage.evictPlugin("enabled")).toBe(true);
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
  });

  it("clears request and chapter on unknown-node load fallback", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("hunt", "Wilds");
    const saved = voyage.serialize();
    saved.dimId = "missing-plugin:sector";
    saved.dimName = "Lost Sector";
    saved.isSurveyed = true;
    voyage.loadState(saved);
    expect(voyage.state.dimId).toBe("hub");
    expect(voyage.state.isSurveyed).toBe(false);
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
  });

  it("clears request and chapter in resetState", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("hunt", "Wilds");
    expect(voyage.state.realmRequest).not.toBeNull();
    voyage.resetState();
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
  });

  it("round-trips request and chapter through serialize and loadState", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("res", "Supply Site");
    const saved = voyage.serialize();
    expect(saved.realmRequest).not.toBeNull();
    expect(saved.chapter).not.toBeNull();

    voyage.resetState();
    voyage.loadState(JSON.parse(JSON.stringify(saved)) as typeof saved);
    expect(voyage.serialize()).toEqual(saved);
    expect(voyage.state.realmRequest).toEqual(saved.realmRequest);
    expect(voyage.state.chapter).toEqual(saved.chapter);
  });

  it("draws no request when Survey on a plugin node costs more than max Energy", () => {
    const { registry, voyage } = makeVoyage();
    registry.registerNode("enabled:expensive", {
      id: "enabled:expensive",
      label: "Expensive Sector",
      desc: "",
      exploreCost: 99,
      isHub: false,
      actions: ["hunt_solitary"],
    });
    voyage.completeJump("enabled:expensive", "Expensive Sector");
    expect(voyage.state.dimId).toBe("enabled:expensive");
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
  });

  it("draws no Brief on a cornered arrival but draws normally when viable", () => {
    const { voyage } = makeVoyage();
    // Ruins (maze): blast costs 6 hull at tier 0, no Map => no viable actions.
    voyage.state.hull = 1;
    voyage.state.modules = [];
    voyage.completeJump("maze", "Ruins");
    expect(voyage.state.dimId).toBe("maze");
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();

    // Normal arrival still draws a request.
    const normal = makeVoyage().voyage;
    normal.completeJump("maze", "Ruins");
    expect(normal.state.realmRequest).not.toBeNull();
    expect(normal.state.realmRequest?.nodeId).toBe("maze");
    expect(normal.state.chapter?.step).toBe(1);
  });

  it("judges settlement against the current request rather than a stale quote.fit", () => {
    const { voyage } = makeVoyage({ random: () => 0 });
    voyage.completeJump("hunt", "Wilds");
    const targetBefore = voyage.state.realmRequest?.targetActionId;
    if (!targetBefore) throw new Error("expected request");
    const matchingQuote = voyage.getQuote(targetBefore);
    expect(matchingQuote.fit).toEqual({ kind: "match" });
    // The state moves to a different open request after the quote was taken.
    voyage.state.realmRequest = {
      ...voyage.state.realmRequest!,
      targetActionId: "hunt_deep",
      trait: "deep",
    };
    const settled = voyage.settleQuote(matchingQuote);
    if (settled.isMenu) throw new Error("expected action settlement");
    expect(settled.success).toBe(true);
    expect(settled.logText).toContain("Request unmet: deep.");
    expect(voyage.state.realmRequest?.status).toBe("open");

    const mismatchQuote = voyage.getQuote("hunt_solitary");
    expect(mismatchQuote.fit).toEqual({ kind: "mismatch", trait: "deep" });
    voyage.state.realmRequest = {
      ...voyage.state.realmRequest!,
      targetActionId: "hunt_solitary",
      trait: "solitude",
    };
    const matched = voyage.settleQuote(mismatchQuote);
    if (matched.isMenu) throw new Error("expected action settlement");
    expect(matched.success).toBe(true);
    expect(matched.logText).toContain("Request met: solitude.");
    expect(voyage.state.realmRequest?.status).toBe("resolved");
  });

  it.each(["START", "ENCOUNTER"])(
    "uses the current %s-phase survival predicate for a direct hub jump",
    (phase) => {
      const closed: unknown[] = [];
      const { voyage } = makeVoyage({ onChapterClose: (summary) => closed.push(summary) });
      voyage.completeJump("hunt", "Wilds");
      voyage.setPhase(phase);
      voyage.state.hull = 1; // survives DEAD, cannot feed the Burner
      voyage.state.fuel = 0;
      voyage.state.flux = 0;
      voyage.completeJump("hub", "Scrapyard Outpost");
      expect(closed).toEqual([]);
      expect(voyage.evaluateSurvival()).toBe("STRANDED");
      expect(voyage.state.realmRequest).not.toBeNull();
      expect(voyage.state.chapter).not.toBeNull();
    },
  );

  it("clears request and chapter immediately when tutorial mode starts", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("hunt", "Wilds");
    expect(voyage.state.realmRequest).not.toBeNull();
    expect(voyage.state.chapter).not.toBeNull();
    voyage.setTutorialInProgress(true);
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
  });

  it("clears a surviving Hub request that names an evicted plugin", () => {
    const { registry, voyage } = makeVoyage();
    registry.registerNode("enabled:sector", {
      id: "enabled:sector",
      label: "Enabled Sector",
      desc: "",
      exploreCost: 1,
      isHub: false,
      actions: ["hunt_solitary"],
    });
    voyage.completeJump("enabled:sector", "Enabled Sector");
    expect(voyage.state.realmRequest?.nodeId).toBe("enabled:sector");
    voyage.state.hull = 0;
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    expect(voyage.state.dimId).toBe("hub");
    expect(voyage.state.realmRequest).not.toBeNull();
    expect(voyage.state.chapter).not.toBeNull();
    expect(voyage.evictPlugin("enabled")).toBe(false);
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
  });

  it("labels plugin action requests with the action label and round-trips saves", () => {
    const { registry, voyage } = makeVoyage();
    registry.registerAction("test-plugin:salvage", {
      label: "Salvage Melt",
      requires: {},
      consumes: [{ res: "energy", amount: () => 1 }],
      produces: [{ res: "flux", amount: () => 4 }],
      logSuccess: "ok",
    });
    registry.registerNode("test-plugin:yard", {
      id: "test-plugin:yard",
      label: "Yard",
      desc: "",
      exploreCost: 1,
      isHub: false,
      actions: ["test-plugin:salvage"],
    });
    voyage.completeJump("test-plugin:yard", "Yard");
    expect(voyage.state.realmRequest).toMatchObject({
      nodeId: "test-plugin:yard",
      targetActionId: "test-plugin:salvage",
      trait: "Salvage Melt",
      direct: true,
    });

    const saved = voyage.serialize();
    const { registry: reg2, voyage: v2 } = makeVoyage();
    reg2.registerAction("test-plugin:salvage", {
      label: "Salvage Melt",
      requires: {},
      consumes: [{ res: "energy", amount: () => 1 }],
      produces: [{ res: "flux", amount: () => 4 }],
      logSuccess: "ok",
    });
    reg2.registerNode("test-plugin:yard", {
      id: "test-plugin:yard",
      label: "Yard",
      desc: "",
      exploreCost: 1,
      isHub: false,
      actions: ["test-plugin:salvage"],
    });
    v2.loadState(JSON.parse(JSON.stringify(saved)) as typeof saved);
    expect(v2.state.realmRequest?.trait).toBe("Salvage Melt");
    expect(v2.state.realmRequest?.targetActionId).toBe("test-plugin:salvage");
  });

  it("keeps long namespaced plugin node/action ids through arrival, judge and save roundtrip", () => {
    const pluginId = "long-plugin-".repeat(6).slice(0, 64);
    const nodeId = `${pluginId}:${"n".repeat(64)}`;
    const actionId = `${pluginId}:${"a".repeat(64)}`;
    expect(nodeId.length).toBeGreaterThan(128);
    expect(actionId.length).toBeGreaterThan(128);
    const { registry, voyage } = makeVoyage();
    const action = {
      label: "Long Salvage",
      requires: {},
      consumes: [{ res: "energy" as const, amount: () => 1 }],
      produces: [{ res: "flux" as const, amount: () => 2 }],
      logSuccess: "ok",
    };
    registry.registerAction(actionId, action);
    registry.registerNode(nodeId, {
      id: nodeId,
      label: "Long Yard",
      desc: "",
      exploreCost: 1,
      isHub: false,
      actions: [actionId],
    });
    voyage.completeJump(nodeId, "Long Yard");
    expect(voyage.state.realmRequest).toMatchObject({
      nodeId,
      targetActionId: actionId,
      trait: "Long Salvage",
    });
    expect(voyage.getQuote(actionId).fit).toEqual({ kind: "match" });

    const saved = voyage.serialize();
    const { registry: reg2, voyage: v2 } = makeVoyage();
    reg2.registerAction(actionId, action);
    reg2.registerNode(nodeId, {
      id: nodeId,
      label: "Long Yard",
      desc: "",
      exploreCost: 1,
      isHub: false,
      actions: [actionId],
    });
    v2.loadState(JSON.parse(JSON.stringify(saved)) as typeof saved);
    expect(v2.state.realmRequest).toMatchObject({
      nodeId,
      targetActionId: actionId,
      trait: "Long Salvage",
    });
  });

  it("replaces a pre-Survey request target when a Burner feed removes its Map", () => {
    const { voyage } = makeVoyage();
    voyage.state.hull = 10;
    voyage.state.energy = 5;
    voyage.state.fuel = 0;
    voyage.state.modules = ["Dimensional Map"];
    voyage.completeJump("maze", "Ruins");
    voyage.setPhase("IDLE");
    const request = voyage.state.realmRequest;
    if (!request) throw new Error("expected arrival request");
    voyage.state.realmRequest = {
      ...request,
      targetActionId: "maze_map_fuel",
      trait: "core",
      constraintTag: "core",
      direct: false,
    };
    const stepBefore = voyage.state.chapter?.step;
    const fed = voyage.feedBurner("module", "Dimensional Map");
    expect(fed?.status).toBe("ready");
    expect(voyage.state.realmRequest).toMatchObject({
      nodeId: "maze",
      targetActionId: "maze_blast",
      trait: "force",
      constraintTag: "force",
      direct: true,
      step: request.step,
    });
    expect(voyage.state.chapter?.step).toBe(stepBefore);
    expect(RequestDeck.judge(voyage.state.realmRequest, "maze_blast")).toEqual({ kind: "match" });
  });

  it("clears a Map-only pre-Survey request when the Burner removes its last viable action", () => {
    const { voyage } = makeVoyage();
    voyage.state.hull = 1;
    voyage.state.energy = 5;
    voyage.state.fuel = 0;
    voyage.state.modules = ["Dimensional Map"];
    voyage.completeJump("maze", "Ruins");
    voyage.setPhase("IDLE");
    const request = voyage.state.realmRequest;
    if (!request) throw new Error("expected arrival request");
    voyage.state.realmRequest = {
      ...request,
      targetActionId: "maze_map_flux",
      trait: "artifact",
      constraintTag: "artifact",
    };
    const chapterBefore = structuredClone(voyage.state.chapter);
    const fed = voyage.feedBurner("module", "Dimensional Map");
    expect(fed?.status).toBe("ready");
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toEqual(chapterBefore);
  });

  it("keeps the arrival request target viable after the node's other actions", () => {
    const { registry, voyage } = makeVoyage();
    registry.registerAction("enabled:spend_fuel", {
      label: "Spend Fuel",
      requires: {},
      consumes: [{ res: "fuel", amount: () => 1 }],
      produces: [{ res: "flux", amount: () => 1 }],
    });
    registry.registerAction("enabled:fuel_work", {
      label: "Fuel Work",
      requires: { fuel: 2 },
      consumes: [{ res: "energy", amount: () => 1 }],
      produces: [{ res: "flux", amount: () => 2 }],
    });
    registry.registerNode("enabled:works", {
      id: "enabled:works",
      label: "Works",
      desc: "",
      exploreCost: 1,
      isHub: false,
      actions: ["enabled:spend_fuel", "enabled:fuel_work"],
    });
    voyage.state.fuel = 2;
    voyage.completeJump("enabled:works", "Works");
    expect(voyage.state.realmRequest).toMatchObject({
      nodeId: "enabled:works",
      targetActionId: "enabled:spend_fuel",
      trait: "Spend Fuel",
      direct: true,
    });
  });

  it("keeps arrival request draws off the settlement hooks.random stream", () => {
    let callsA = 0;
    const a = makeVoyage({
      random: () => {
        callsA += 1;
        return 0;
      },
    }).voyage;
    a.completeJump("res", "Supply Site");
    expect(callsA).toBe(0);
    expect(a.state.realmRequest).not.toBeNull();

    let callsB = 0;
    const b = makeVoyage({
      random: () => {
        callsB += 1;
        return 0.999;
      },
    }).voyage;
    b.completeJump("res", "Supply Site");
    expect(callsB).toBe(0);
    expect(b.state.realmRequest).toEqual(a.state.realmRequest);
    expect(b.state.chapter).toEqual(a.state.chapter);

    const quote = a.getQuote(a.state.realmRequest!.targetActionId);
    a.settleQuote(quote);
    expect(callsA).toBe(1);
  });
});

describe("voyage old-save Realm Request backfill", () => {
  function oldArchiveAt(nodeId: "hub" | "res" | "hunt"): Record<string, unknown> {
    const { voyage } = makeVoyage();
    if (nodeId !== "hub") voyage.completeJump(nodeId, nodeId === "res" ? "Supply Site" : "Wilds");
    const saved = voyage.serialize() as unknown as Record<string, unknown>;
    delete saved["realmRequest"];
    delete saved["chapter"];
    return saved;
  }

  it("backfills an old non-Hub archive deterministically without hooks.random", () => {
    const saved = oldArchiveAt("res");
    const callsA: number[] = [];
    const a = makeVoyage({
      random: () => {
        callsA.push(1);
        return 0;
      },
    }).voyage;
    a.loadState(structuredClone(saved) as never);
    expect(callsA).toEqual([]);
    expect(a.state.realmRequest).toMatchObject({
      nodeId: "res",
      problemTag: "supply",
      status: "open",
      step: 1,
    });
    expect(a.state.chapter).toEqual({
      problemTag: "supply",
      step: 1,
      resolved: 0,
      lastActorKey: null,
      lastTargetKey: null,
    });

    const callsB: number[] = [];
    const b = makeVoyage({
      random: () => {
        callsB.push(1);
        return 0.999;
      },
    }).voyage;
    b.loadState(structuredClone(saved) as never);
    expect(callsB).toEqual([]);
    expect(b.state.realmRequest).toEqual(a.state.realmRequest);
    expect(b.state.chapter).toEqual(a.state.chapter);

    const fresh = makeVoyage().voyage;
    fresh.completeJump("res", "Supply Site");
    expect(a.state.realmRequest).toEqual(fresh.state.realmRequest);
    expect(a.state.chapter).toEqual(fresh.state.chapter);
  });

  it("backfills a direct request on an old archive with one viable action", () => {
    let calls = 0;
    const { voyage } = makeVoyage({
      random: () => {
        calls += 1;
        return 0;
      },
    });
    voyage.loadState(oldArchiveAt("hunt") as never);
    expect(calls).toBe(0);
    expect(voyage.state.realmRequest).toMatchObject({
      nodeId: "hunt",
      problemTag: "beasts",
      targetActionId: "hunt_solitary",
      trait: "solitude",
      direct: true,
      step: 1,
    });
    expect(voyage.state.chapter?.step).toBe(1);
  });

  it("does not backfill an old archive at the Hub", () => {
    let calls = 0;
    const { voyage } = makeVoyage({
      random: () => {
        calls += 1;
        return 0;
      },
    });
    voyage.loadState(oldArchiveAt("hub") as never);
    expect(voyage.state.dimId).toBe("hub");
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
    expect(calls).toBe(0);
  });

  it("treats explicit null fields at a non-Hub as intentional, not an old archive", () => {
    let calls = 0;
    const { voyage } = makeVoyage({
      random: () => {
        calls += 1;
        return 0;
      },
    });
    const saved = { ...oldArchiveAt("res"), realmRequest: null, chapter: null };
    voyage.loadState(saved as never);
    expect(voyage.state.dimId).toBe("res");
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
    expect(calls).toBe(0);
  });

  it("does not backfill malformed raw fields and restores both to null", () => {
    let calls = 0;
    const { voyage } = makeVoyage({
      random: () => {
        calls += 1;
        return 0;
      },
    });
    const saved = {
      ...oldArchiveAt("res"),
      realmRequest: { nodeId: "res", bad: true },
      chapter: "corrupt",
    };
    voyage.loadState(saved as never);
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
    expect(calls).toBe(0);
  });

  it("does not backfill a non-Hub archive marked tutorialInProgress", () => {
    let calls = 0;
    const { voyage } = makeVoyage({
      random: () => {
        calls += 1;
        return 0;
      },
    });
    const saved = { ...oldArchiveAt("res"), tutorialInProgress: true };
    voyage.loadState(saved as never);
    expect(voyage.state.realmRequest).toBeNull();
    expect(voyage.state.chapter).toBeNull();
    expect(calls).toBe(0);
  });
});

describe("voyage Journal", () => {
  const samplePage = (chapter: number): JournalPage => ({
    chapter,
    waypoint: chapter,
    realm: "Scrapyard Outpost",
    difficulty: "normal",
    problemTag: "beasts",
    stepsTotal: 1,
    stepsResolved: 0,
    lastTrait: "solitude",
    resolved: false,
  });

  it("starts empty and appends a page only when a Hub chapter closes", () => {
    const summaries: ChapterSummary[] = [];
    const pages: JournalPage[] = [];
    const { voyage } = makeVoyage({
      onChapterClose: (summary, page) => {
        summaries.push(summary);
        pages.push(page);
      },
    });
    expect(voyage.state.journal).toEqual([]);
    voyage.completeJump("hunt", "Wilds");
    expect(voyage.state.journal).toEqual([]);
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    const expected: JournalPage = {
      chapter: 1,
      waypoint: 3,
      realm: "Scrapyard Outpost",
      difficulty: "normal",
      problemTag: "beasts",
      stepsTotal: 1,
      stepsResolved: 0,
      lastTrait: "solitude",
      resolved: false,
    };
    expect(voyage.getJournal()).toEqual([expected]);
    expect(voyage.getSnapshot().journal).toEqual([expected]);
    expect(voyage.serialize().journal).toEqual([expected]);
    expect(summaries).toEqual([
      {
        problemTag: "beasts",
        stepsTotal: 1,
        stepsResolved: 0,
        lastNodeId: "hunt",
        lastTrait: "solitude",
      },
    ]);
    expect(pages).toEqual([expected]);
  });

  it("marks a fully resolved chapter page resolved and clones journal reads", () => {
    const { voyage } = makeVoyage({ random: () => 0 });
    voyage.completeJump("hunt", "Wilds");
    const quote = voyage.getQuote("hunt_solitary");
    const settled = voyage.settleQuote(quote);
    if (settled.isMenu) throw new Error("expected action settlement");
    expect(settled.success).toBe(true);
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    const journal = voyage.getJournal();
    expect(journal).toEqual([
      expect.objectContaining({ chapter: 1, stepsResolved: 1, stepsTotal: 1, resolved: true }),
    ]);
    const snapshot = voyage.getSnapshot();
    snapshot.journal[0]!.realm = "Mutated";
    const copy = voyage.getJournal();
    copy[0]!.chapter = 99;
    expect(voyage.state.journal[0]?.realm).toBe("Scrapyard Outpost");
    expect(voyage.state.journal[0]?.chapter).toBe(1);
  });

  it("numbers chapters and waypoints across hubs and round-trips through saves", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("hunt", "Wilds");
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    voyage.state.fuel = 10;
    voyage.completeJump("res", "Supply Site");
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    const journal = voyage.getJournal();
    expect(journal).toHaveLength(2);
    expect(journal[0]).toMatchObject({
      chapter: 1,
      waypoint: 3,
      realm: "Scrapyard Outpost",
      problemTag: "beasts",
    });
    expect(journal[1]).toMatchObject({
      chapter: 2,
      waypoint: 5,
      realm: "Scrapyard Outpost",
      problemTag: "supply",
    });

    const saved = voyage.serialize();
    const resumed = makeVoyage().voyage;
    resumed.loadState(JSON.parse(JSON.stringify(saved)));
    expect(resumed.getJournal()).toEqual(journal);
    expect(resumed.serialize().journal).toEqual(journal);

    const old = JSON.parse(JSON.stringify(saved)) as Record<string, unknown>;
    delete old["journal"];
    const legacy = makeVoyage().voyage;
    legacy.loadState(old as never);
    expect(legacy.state.journal).toEqual([]);
  });

  it("never appends on lethal, stranded, or tutorial Hub arrivals", () => {
    const closed: unknown[] = [];
    const lethal = makeVoyage({ onChapterClose: (summary) => closed.push(summary) }).voyage;
    lethal.completeJump("hunt", "Wilds");
    lethal.state.hull = 0;
    lethal.state.fuel = 10;
    lethal.completeJump("hub", "Scrapyard Outpost");
    expect(lethal.state.journal).toEqual([]);
    expect(lethal.state.chapter).not.toBeNull();

    const { registry, voyage: stranded } = makeVoyage({
      onChapterClose: (summary) => closed.push(summary),
    });
    registry.registerNode("test-hub", {
      id: "test-hub",
      label: "Test Hub",
      desc: "",
      exploreCost: 5,
      isHub: true,
      actions: [],
    });
    stranded.completeJump("hunt", "Wilds");
    stranded.state.hull = 1;
    stranded.state.fuel = 0;
    stranded.completeJump("test-hub", "Test Hub");
    expect(stranded.state.journal).toEqual([]);

    const tutorial = makeVoyage({ onChapterClose: (summary) => closed.push(summary) }).voyage;
    tutorial.setTutorialInProgress(true);
    tutorial.completeJump("hunt", "Wilds");
    tutorial.state.fuel = 10;
    tutorial.completeJump("hub", "Scrapyard Outpost");
    expect(tutorial.state.journal).toEqual([]);
    expect(tutorial.state.chapter).toBeNull();
    expect(closed).toEqual([]);
  });

  it("keeps finished pages across tutorial toggles and clears them on resetState", () => {
    const { voyage } = makeVoyage();
    voyage.completeJump("hunt", "Wilds");
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    expect(voyage.state.journal).toHaveLength(1);
    voyage.setTutorialInProgress(true);
    expect(voyage.state.journal).toHaveLength(1);
    voyage.setTutorialInProgress(false);
    expect(voyage.state.journal).toHaveLength(1);
    voyage.resetState();
    expect(voyage.state.journal).toEqual([]);
    expect(voyage.getJournal()).toEqual([]);
  });

  it("caps the journal at MAX_JOURNAL_PAGES keeping the most recent pages", () => {
    const { voyage } = makeVoyage();
    voyage.state.journal = Array.from({ length: MAX_JOURNAL_PAGES }, (_, i) => samplePage(i + 1));
    voyage.completeJump("hunt", "Wilds");
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    let journal = voyage.getJournal();
    expect(journal).toHaveLength(MAX_JOURNAL_PAGES);
    expect(journal[0]?.chapter).toBe(2);
    expect(journal[MAX_JOURNAL_PAGES - 1]?.chapter).toBe(MAX_JOURNAL_PAGES + 1);

    voyage.state.fuel = 10;
    voyage.completeJump("hunt", "Wilds");
    voyage.state.fuel = 10;
    voyage.completeJump("hub", "Scrapyard Outpost");
    journal = voyage.getJournal();
    expect(journal).toHaveLength(MAX_JOURNAL_PAGES);
    expect(journal[0]?.chapter).toBe(3);
    expect(journal[MAX_JOURNAL_PAGES - 1]?.chapter).toBe(MAX_JOURNAL_PAGES + 2);
  });
});
