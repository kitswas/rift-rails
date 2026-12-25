import { describe, expect, it } from "vitest";
import { buildGameData } from "../src/game/data";
import { BalanceDriver } from "../scripts/balance/harness";
import type { LegalAction } from "../scripts/balance/harness";
import type { Policy } from "../scripts/balance/policies";
import {
  CompetentPolicy,
  LookaheadPolicy,
  RequestAwarePolicy,
  ScriptedPolicy,
  pickBurn,
  scoreResources,
} from "../scripts/balance/policies";
import {
  actionCounts,
  driftMismatch,
  parseConfigOverrides,
  parsePresetOverrides,
  parsePresetSweep,
  parseSweep,
  survivalByChapter,
  waypointHistogram,
} from "../scripts/balance/report";

const MAX_STEPS = 300;
const CONTENT = buildGameData();

function play(driver: BalanceDriver, policy: Policy): void {
  let steps = 0;
  while (!driver.isTerminal() && steps < MAX_STEPS) {
    const actions = driver.legalActions();
    if (actions.length === 0) break;
    driver.apply(policy.choose(actions, driver));
    steps += 1;
  }
}

describe("balance harness", () => {
  it("plays the content it is given", () => {
    const content = buildGameData({ config: { START_FUEL: 99, HUNT_DEEP_WPN_REQ: 5 } });
    const driver = new BalanceDriver({ content, seed: 1 });
    expect(driver.content).toBe(content);
    expect(driver.voyage.state.fuel).toBe(99);
    expect(driver.registry.getAction("hunt_deep")?.requires.weaponTier).toBe(5);
  });

  it("is deterministic for a fixed seed", () => {
    const a = new BalanceDriver({ content: CONTENT, seed: 42 });
    const b = new BalanceDriver({ content: CONTENT, seed: 42 });
    play(a, new ScriptedPolicy());
    play(b, new ScriptedPolicy());
    expect(JSON.stringify(a.snapshot())).toBe(JSON.stringify(b.snapshot()));
    expect(a.conduit.serialize()).toEqual(b.conduit.serialize());
  });

  it("checkpoint/restore round-trips the voyage and the RNG", () => {
    const driver = new BalanceDriver({ content: CONTENT, seed: 7 });
    const policy = new ScriptedPolicy();
    for (let i = 0; i < 5; i += 1) {
      driver.apply(policy.choose(driver.legalActions(), driver));
    }
    const checkpoint = driver.checkpoint();
    const before = JSON.stringify(driver.snapshot());
    const rngBefore = driver.rng.state;

    for (let i = 0; i < 5; i += 1) {
      const actions = driver.legalActions();
      if (actions.length === 0) break;
      driver.apply(policy.choose(actions, driver));
    }
    driver.restore(checkpoint);

    expect(JSON.stringify(driver.snapshot())).toBe(before);
    expect(driver.rng.state).toBe(rngBefore);
  });

  it("rebuilds a menu phase on restore", () => {
    const driver = new BalanceDriver({ content: CONTENT, seed: 5 });
    driver.apply({ kind: "explore" });
    const yard = driver
      .legalActions()
      .find((action) => action.kind === "menu" && driver.menu[action.index]?.actId === "hub_yard");
    expect(yard).toBeDefined();
    if (!yard) return;
    driver.apply(yard);
    expect(driver.phase()).toBe("YARD_ROOT");

    const checkpoint = driver.checkpoint();
    driver.apply(driver.legalActions()[0]!);
    driver.restore(checkpoint);

    expect(driver.phase()).toBe("YARD_ROOT");
    expect(driver.legalActions().length).toBeGreaterThan(0);
  });

  it("mounts plugins through their real lifecycle", () => {
    const driver = new BalanceDriver({ content: CONTENT, seed: 3, plugins: ["rift-salvager"] });
    expect(driver.pluginActions).toContain("rift-salvager:salvage_melt");
    expect(driver.pluginNodes).toContain("rift-salvager:salvage_yard");
    const action = driver.registry.getAction("rift-salvager:salvage_melt");
    expect(action).toBeDefined();
    expect(action?.consumes.length).toBe(2);
  });

  it("values resources with hub-derived exchange rates", () => {
    // One hull point is worth less than one jump of fuel, but more than zero.
    expect(scoreResources(100, 0, 0, CONTENT.config)).toBeGreaterThan(0);
    expect(scoreResources(0, 100, 100, CONTENT.config)).toBe(-Infinity);
  });

  it("competent policy is deterministic for a fixed seed", () => {
    const a = new BalanceDriver({ content: CONTENT, seed: 11 });
    const b = new BalanceDriver({ content: CONTENT, seed: 11 });
    play(a, new CompetentPolicy());
    play(b, new CompetentPolicy());
    expect(JSON.stringify(a.snapshot())).toBe(JSON.stringify(b.snapshot()));
  });

  it("competent band survives at least as long as the scripted line", () => {
    const run = (policy: Policy): number => {
      const waypoints: number[] = [];
      for (let seed = 1; seed <= 3; seed += 1) {
        const driver = new BalanceDriver({ content: CONTENT, seed });
        play(driver, policy);
        waypoints.push(driver.snapshot().jumpCount);
      }
      return waypoints.reduce((sum, value) => sum + value, 0) / waypoints.length;
    };
    expect(run(new CompetentPolicy())).toBeGreaterThanOrEqual(
      run(new ScriptedPolicy({ hubServices: true })),
    );
  });

  it("competent policy actually forges upgrades on a healthy hull", () => {
    // Guards the forge gate in pickForge: if the hull-safety margin ever
    // exceeds max hull again, competent play silently stops upgrading.
    const tiers = [1, 2, 3].map((seed) => {
      const driver = new BalanceDriver({ content: CONTENT, seed });
      play(driver, new CompetentPolicy());
      const snap = driver.snapshot();
      return snap.engineTier + snap.weaponTier;
    });
    expect(Math.max(...tiers)).toBeGreaterThan(0);
  });

  it("summarizes survival by chapter and final waypoints", () => {
    const runs = [
      { waypoint: 5, cause: "wreck" },
      { waypoint: 15, cause: "wreck" },
      { waypoint: 35, cause: "stranded" },
    ];
    expect(survivalByChapter(runs, 3)).toEqual([2 / 3, 1 / 3, 1 / 3]);
    expect(waypointHistogram(runs)).toEqual([
      [5, 1],
      [15, 1],
      [35, 1],
    ]);
  });

  it("totals applied actions across runs, tolerating missing maps", () => {
    expect(
      actionCounts([
        { waypoint: 1, cause: "wreck", actions: { jump: 2, "burn:plating": 1 } },
        { waypoint: 1, cause: "wreck", actions: { jump: 1 } },
        { waypoint: 1, cause: "wreck" },
      ]),
    ).toEqual({ jump: 3, "burn:plating": 1 });
  });

  it("flags drift that diverges from analytic beyond tolerance", () => {
    const analytic = { fuel: 0.47, hull: -2.53, flux: 3.27 };
    expect(driftMismatch({ fuel: 0.45, hull: -2.55, flux: 3.25 }, analytic, 0.15)).toEqual([]);
    expect(driftMismatch({ fuel: 0.56, hull: -3.05, flux: 3.36 }, analytic, 0.15)).toEqual([
      "hull observed -3.05 vs analytic -2.53",
    ]);
  });

  it("parses a preset sweep spec", () => {
    expect(parsePresetSweep("easy.huntWinRateDelta=-0.1,0.1,0.3")).toEqual({
      preset: "easy",
      field: "huntWinRateDelta",
      values: [-0.1, 0.1, 0.3],
    });
    expect(parsePresetSweep("hard.hubCostDelta=1,2")).toEqual({
      preset: "hard",
      field: "hubCostDelta",
      values: [1, 2],
    });
    expect(() => parsePresetSweep("expert.startFuel=10")).toThrow();
    expect(() => parsePresetSweep("easy.depthStakeMult=1")).toThrow();
    expect(() => parsePresetSweep("easy=1")).toThrow();
  });

  it("parses preset overrides", () => {
    expect(parsePresetOverrides("easy.huntWinRateDelta=0.1,easy.hubCostDelta=-1")).toEqual([
      { preset: "easy", field: "huntWinRateDelta", value: 0.1 },
      { preset: "easy", field: "hubCostDelta", value: -1 },
    ]);
    expect(() => parsePresetOverrides("easy.huntWinRateDelta=0.1,0.2")).toThrow();
    expect(() => parsePresetOverrides("expert.startFuel=10")).toThrow();
  });

  it("parses config overrides", () => {
    expect(parseConfigOverrides("BURNER_PLATING_HULL_COST=4,START_FUEL=7")).toEqual({
      BURNER_PLATING_HULL_COST: 4,
      START_FUEL: 7,
    });
    expect(() => parseConfigOverrides("BURNER_PLATING_HULL_COST=abc")).toThrow();
    expect(() => parseConfigOverrides("=4")).toThrow();
  });

  it("parses a sweep spec", () => {
    expect(parseSweep("HUB_REST_HULL_YIELD=30,50")).toEqual({
      key: "HUB_REST_HULL_YIELD",
      values: [30, 50],
    });
    expect(() => parseSweep("nope")).toThrow();
    expect(() => parseSweep("HULL=1,abc")).toThrow();
  });

  it("lookahead bands survive at least as long as the scripted line", () => {
    const run = (policy: ScriptedPolicy | LookaheadPolicy): number => {
      const waypoints: number[] = [];
      for (let seed = 1; seed <= 3; seed += 1) {
        const driver = new BalanceDriver({ content: CONTENT, seed });
        play(driver, policy);
        waypoints.push(driver.snapshot().jumpCount);
      }
      return waypoints.reduce((sum, value) => sum + value, 0) / waypoints.length;
    };
    // The bare early line; the hub-services line is exercised by the competent floor test.
    const scripted = run(new ScriptedPolicy());
    const normal = run(new LookaheadPolicy({ depth: 1 }));
    expect(normal).toBeGreaterThanOrEqual(scripted);
  });

  it("offers Burner feeds when travel Fuel is out of reach and applies them", () => {
    const driver = new BalanceDriver({
      content: CONTENT,
      seed: 1,
      initialFuel: 0,
      initialYard: "exo",
    });
    const burns = driver.legalActions().filter((action) => action.kind === "burn");
    expect(burns).toEqual([
      { kind: "burn", feed: "plating", itemName: null },
      { kind: "burn", feed: "module", itemName: "Exoplating" },
    ]);

    const moduleOffer = burns.find((action) => action.kind === "burn" && action.feed === "module");
    expect(moduleOffer).toEqual({ kind: "burn", feed: "module", itemName: "Exoplating" });

    const before = driver.snapshot();
    driver.apply({ kind: "burn", feed: "plating", itemName: null });
    expect(driver.snapshot().hull).toBe(before.hull - CONTENT.config.BURNER_PLATING_HULL_COST);
    expect(driver.snapshot().fuel).toBe(before.fuel + CONTENT.config.BURNER_PLATING_FUEL);

    if (moduleOffer) driver.apply(moduleOffer);
    expect(driver.snapshot().modules).toEqual([]);
    expect(driver.snapshot().fuel).toBeGreaterThan(
      before.fuel + CONTENT.config.BURNER_PLATING_FUEL,
    );
  });

  it("orders Burner feeds plating-first by default and parts-first on request", () => {
    const driver = new BalanceDriver({
      content: CONTENT,
      seed: 1,
      initialFuel: 0,
      initialYard: "astro",
    });
    driver.voyage.state.hull = 20;
    expect(driver.snapshot().modules).toEqual(["Astrolabe"]);
    const burns = driver.legalActions().filter((action) => action.kind === "burn");
    expect(burns).toEqual([
      { kind: "burn", feed: "plating", itemName: null },
      { kind: "burn", feed: "module", itemName: "Astrolabe" },
    ]);

    expect(pickBurn(burns)).toEqual({ kind: "burn", feed: "plating", itemName: null });
    expect(pickBurn(burns, "plating")).toEqual({
      kind: "burn",
      feed: "plating",
      itemName: null,
    });
    expect(pickBurn(burns, "parts")).toEqual({
      kind: "burn",
      feed: "module",
      itemName: "Astrolabe",
    });
    expect(
      pickBurn(
        [
          { kind: "burn", feed: "carriage", itemName: "Greenhouse" },
          { kind: "burn", feed: "plating", itemName: null },
        ],
        "parts",
      ),
    ).toEqual({ kind: "burn", feed: "carriage", itemName: "Greenhouse" });

    for (const make of [
      (burnOrder: "plating" | "parts" = "plating") => new ScriptedPolicy({ burnOrder }),
      (burnOrder: "plating" | "parts" = "plating") => new CompetentPolicy({ burnOrder }),
      (burnOrder: "plating" | "parts" = "plating") => new LookaheadPolicy({ depth: 0, burnOrder }),
      (burnOrder: "plating" | "parts" = "plating") =>
        new RequestAwarePolicy({ depth: 0, burnOrder }),
    ]) {
      expect(make().choose(burns, driver)).toEqual({
        kind: "burn",
        feed: "plating",
        itemName: null,
      });
      expect(make("parts").choose(burns, driver)).toEqual({
        kind: "burn",
        feed: "module",
        itemName: "Astrolabe",
      });
    }
  });

  it("request-aware policy skips a match that threatens the critical Hull band", () => {
    const driver = new BalanceDriver({ content: CONTENT, seed: 1, initialEngineTier: 1 });
    driver.apply({ kind: "jump" });
    driver.apply({ kind: "explore" });
    expect(driver.phase()).toBe("ENCOUNTER");
    driver.voyage.state.realmRequest = {
      nodeId: "res",
      problemTag: "supply",
      constraintTag: "iron",
      trait: "iron",
      targetActionId: "res_drill",
      direct: false,
      status: "open",
      step: 1,
      actorKey: null,
      targetKey: null,
      templateKey: null,
    };
    const policy = new RequestAwarePolicy({ depth: 1 });
    const fallback = new LookaheadPolicy({ depth: 1 });

    // Hull 20 - 3 Drill cost = 17 > CRITICAL_HULL_THRESHOLD (6): take the match.
    driver.voyage.state.hull = 20;
    const taken = policy.choose(driver.legalActions(), driver);
    expect(taken.kind === "menu" ? driver.menu[taken.index]?.actId : undefined).toBe("res_drill");

    // Hull 9 - 3 = 6, not above the critical band: fall back to the band's choice.
    driver.voyage.state.hull = 9;
    const expected = fallback.choose(driver.legalActions(), driver);
    const actual = policy.choose(driver.legalActions(), driver);
    expect(actual).toEqual(expected);
  });

  it("request-aware policy hides a hull-rejected match from the fallback policy", () => {
    const driver = new BalanceDriver({ content: CONTENT, seed: 1, initialEngineTier: 1 });
    driver.apply({ kind: "jump" });
    driver.apply({ kind: "explore" });
    expect(driver.phase()).toBe("ENCOUNTER");
    driver.voyage.state.realmRequest = {
      nodeId: "res",
      problemTag: "supply",
      constraintTag: "iron",
      trait: "iron",
      targetActionId: "res_drill",
      direct: false,
      status: "open",
      step: 1,
      actorKey: null,
      targetKey: null,
      templateKey: null,
    };
    driver.voyage.state.hull = 9;
    const actions = driver.legalActions();
    const policy = new RequestAwarePolicy({ depth: 1 });
    const inner = (
      policy as unknown as {
        inner: { choose: (a: LegalAction[], d: BalanceDriver) => LegalAction };
      }
    ).inner;
    const seen: LegalAction[][] = [];
    const original = inner.choose.bind(inner);
    inner.choose = (list, d) => {
      seen.push(list);
      return original(list, d);
    };
    const chosen = policy.choose(actions, driver);
    const remaining = actions.filter(
      (action) => !(action.kind === "menu" && driver.menu[action.index]?.actId === "res_drill"),
    );
    expect(remaining.length).toBeGreaterThan(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual(remaining);
    expect(
      seen[0]?.some(
        (action) => action.kind === "menu" && driver.menu[action.index]?.actId === "res_drill",
      ),
    ).toBe(false);
    const chooseId = (action: LegalAction): string | undefined =>
      action.kind === "menu" ? driver.menu[action.index]?.actId : undefined;
    expect(chooseId(chosen)).not.toBe("res_drill");
  });
});
