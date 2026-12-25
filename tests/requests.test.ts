import { describe, expect, it } from "vitest";
import { RequestDeck, isKnownTrait, traitGlyph, traitLabel } from "../src/game/requests";
import type {
  ArriveResult,
  ChapterState,
  NarrativeTemplate,
  RealmRequest,
} from "../src/game/requests";
import { TEST_CONTENT } from "./helpers/content";
import { contentRegistry } from "./helpers/contentRegistry";
import { ConduitDeck } from "../src/game/conduit";
import { DifficultyModule } from "../src/game/difficulty";
import { resolveActionQuote } from "../src/game/actionQuote";
import { Voyage, createInitialState } from "../src/game/voyage";
import { MAX_CHAPTER_STEPS, MAX_REQUEST_ID_CHARS, MAX_REQUEST_TAG_CHARS } from "../src/game/policy";
import type { ActionId, NodeId, SaveState } from "../src/game/types";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REGISTRY = contentRegistry();
const DIFFICULTY = new DifficultyModule({
  presets: TEST_CONTENT.difficulties,
  config: TEST_CONTENT.config,
});
const VIABILITY_VOYAGE = new Voyage(
  REGISTRY,
  TEST_CONTENT.config,
  new ConduitDeck({
    runway: TEST_CONTENT.runway,
    sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
    waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
    adjectives: TEST_CONTENT.procedural.adjectives,
    nouns: TEST_CONTENT.procedural.nouns,
    random: () => 0.5,
  }),
  DIFFICULTY,
);
const BASE_NODES: NodeId[] = ["hunt", "res", "maze"];
const MODULES: string[][] = [
  [],
  ...Object.values(TEST_CONTENT.yard)
    .filter((item) => item.type === "module")
    .map((item) => [item.name]),
];

function arrivalState(overrides: Partial<SaveState> = {}): SaveState {
  const engineTier = overrides.engineTier ?? 0;
  return {
    ...createInitialState(TEST_CONTENT.config),
    energy: TEST_CONTENT.config.START_ENERGY + engineTier,
    ...overrides,
  };
}

function postSurveyViable(state: SaveState, nodeId: NodeId): ActionId[] {
  const node = REGISTRY.getNode(nodeId);
  if (!node) return [];
  return VIABILITY_VOYAGE.viableAfterSurvey(nodeId, node.actions, state);
}

function arrive(
  state: SaveState,
  nodeId: NodeId,
  viable: readonly ActionId[],
  chapter: ChapterState | null,
  random: () => number = () => 0.5,
  templates: readonly NarrativeTemplate[] = [],
): ArriveResult {
  const node = REGISTRY.getNode(nodeId);
  if (!node) throw new Error(`missing node ${nodeId}`);
  const result = RequestDeck.arrive({
    state,
    nodeId,
    actions: node.actions,
    viableActions: viable,
    chapter,
    templates,
    random,
  });
  if (!result) throw new Error("expected arrive result");
  return result;
}

describe("RequestDeck.arrive determinism and shape", () => {
  it("draws the same request from the same fixed random stream", () => {
    const state = arrivalState({ engineTier: 2, weaponTier: 2 });
    const viable = postSurveyViable(state, "hunt");
    expect(viable.length).toBeGreaterThan(1);
    const a = arrive(state, "hunt", viable, null, mulberry32(7));
    const b = arrive(state, "hunt", viable, null, mulberry32(7));
    expect(a).toEqual(b);
    expect(a.request.targetActionId).toBeTruthy();
    expect(a.request.problemTag).toBe("beasts");
    expect(a.request.step).toBe(1);
    expect(a.chapter).toEqual({
      problemTag: "beasts",
      step: 1,
      resolved: 0,
      lastActorKey: null,
      lastTargetKey: null,
    });
  });

  it("lets the injected random pick among multiple viable actions", () => {
    const state = arrivalState({ engineTier: 2, weaponTier: 2 });
    const viable = postSurveyViable(state, "hunt");
    const low = arrive(state, "hunt", viable, null, () => 0);
    const high = arrive(state, "hunt", viable, null, () => 0.999);
    expect(low.request.targetActionId).toBe(viable[0]);
    expect(high.request.targetActionId).toBe(viable[viable.length - 1]);
    expect(low.request.targetActionId).not.toBe(high.request.targetActionId);
    expect(low.request.trait).toBe("solitude");
    expect(high.request.trait).toBe("deep");
  });

  it("returns null when viableActions is explicitly empty (cornered arrival)", () => {
    const state = arrivalState();
    const node = REGISTRY.getNode("maze");
    if (!node) throw new Error("missing maze");
    expect(
      RequestDeck.arrive({
        state,
        nodeId: "maze",
        actions: node.actions,
        viableActions: [],
        chapter: null,
        templates: [],
        random: () => 0,
      }),
    ).toBeNull();
    // Empty candidates with explicit viableActions is also cornered.
    expect(
      RequestDeck.arrive({
        state,
        nodeId: "maze",
        actions: [],
        viableActions: [],
        chapter: null,
        templates: [],
        random: () => 0,
      }),
    ).toBeNull();
  });

  it("marks a one-viable-action arrival direct and never targets outside the viable set", () => {
    const state = arrivalState({ engineTier: 0 });
    const directCases: Array<[NodeId, boolean]> = [
      ["hunt", true],
      ["maze", true],
      ["res", false],
    ];
    for (const [nodeId, expectedDirect] of directCases) {
      const viable = postSurveyViable(state, nodeId);
      const { request } = arrive(state, nodeId, viable, null, () => 0.999);
      expect(viable.length, nodeId).toBeGreaterThan(0);
      expect(request.direct, nodeId).toBe(expectedDirect);
      expect(request.direct, nodeId).toBe(viable.length === 1);
      expect(viable, nodeId).toContain(request.targetActionId);
    }
    // Tier 0 res has Siphon and Harvest affordable after the Survey cost.
    expect(postSurveyViable(state, "res")).toEqual(["res_siphon", "res_harvest"]);
    expect(postSurveyViable(state, "hunt")).toEqual(["hunt_solitary"]);
    expect(postSurveyViable(state, "maze")).toEqual(["maze_blast"]);
  });

  it("truncates oversized tags and keeps only plain JSON values", () => {
    const state = arrivalState();
    const nodeId = "plugin:" + "x".repeat(120);
    REGISTRY.registerNode(nodeId, {
      id: nodeId,
      label: "Long",
      desc: "",
      exploreCost: 1,
      isHub: false,
      actions: ["hunt_solitary"],
    });
    try {
      const arrived = RequestDeck.arrive({
        state,
        nodeId,
        actions: ["hunt_solitary"],
        viableActions: ["hunt_solitary"],
        chapter: null,
        templates: [
          { key: "k".repeat(120), actorKey: "a".repeat(120), targetKey: "t".repeat(120) },
        ],
        random: () => Number.NaN,
      });
      if (!arrived) throw new Error("expected arrive result");
      const { request, chapter } = arrived;
      // Plugin ids use the wider ID bound and stay intact; free-text tags stay at 64.
      expect(request.nodeId).toBe(nodeId);
      expect(request.nodeId.length).toBeGreaterThan(MAX_REQUEST_TAG_CHARS);
      expect(request.nodeId.length).toBeLessThanOrEqual(MAX_REQUEST_ID_CHARS);
      expect(request.targetActionId.length).toBeLessThanOrEqual(MAX_REQUEST_ID_CHARS);
      expect(request.problemTag.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
      expect(request.trait.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
      expect(request.templateKey?.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
      expect(request.actorKey?.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
      expect(request.targetKey?.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
      expect(chapter.problemTag.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
      expect(JSON.parse(JSON.stringify({ request, chapter }))).toEqual({ request, chapter });
    } finally {
      REGISTRY.unregisterNode(nodeId);
    }
  });

  it("keeps long namespaced plugin node and action ids through arrive and judge", () => {
    const state = arrivalState();
    const pluginId = "p".repeat(64);
    const nodeId = `${pluginId}:${"n".repeat(64)}`;
    const actionId = `${pluginId}:${"a".repeat(64)}`;
    expect(nodeId.length).toBeGreaterThan(128);
    expect(actionId.length).toBeGreaterThan(128);
    const arrived = RequestDeck.arrive({
      state,
      nodeId,
      actions: [actionId],
      viableActions: [actionId],
      chapter: null,
      templates: [],
      random: () => 0,
      getActionLabel: (id) => (id === actionId ? "Long Salvage" : undefined),
    });
    if (!arrived) throw new Error("expected arrive result");
    expect(arrived.request.nodeId).toBe(nodeId);
    expect(arrived.request.targetActionId).toBe(actionId);
    expect(arrived.request.trait).toBe("Long Salvage");
    expect(RequestDeck.judge(arrived.request, actionId)).toEqual({ kind: "match" });
  });

  it("retargets an open request without changing its step, and clears when nothing is viable", () => {
    const request: RealmRequest = {
      nodeId: "res",
      problemTag: "supply",
      constraintTag: "iron",
      trait: "iron",
      targetActionId: "res_drill",
      direct: false,
      status: "open",
      step: 4,
      actorKey: "kora",
      targetKey: "rock",
      templateKey: "tpl",
    };
    // Target removed from viable: replaced by the first viable action.
    const replaced = RequestDeck.retarget(request, ["res_siphon"]);
    expect(replaced).toEqual({
      ...request,
      targetActionId: "res_siphon",
      trait: "vapor",
      constraintTag: "vapor",
      direct: true,
    });
    // Target still viable: kept, only the direct flag refreshes.
    expect(RequestDeck.retarget(request, ["res_siphon", "res_drill", "res_harvest"])).toEqual({
      ...request,
      direct: false,
    });
    expect(RequestDeck.retarget(request, ["res_drill"])).toEqual({
      ...request,
      direct: true,
    });
    expect(RequestDeck.retarget(request, [])).toBeNull();
  });

  it("omits template keys when no plugin narrative template is supplied", () => {
    const state = arrivalState();
    const { request } = arrive(state, "res", ["res_siphon", "res_harvest"], null, () => 0);
    expect(request.templateKey).toBeNull();
    expect(request.actorKey).toBeNull();
    expect(request.targetKey).toBeNull();
    expect(traitLabel(request.trait)).toBe(request.trait);
    expect(traitLabel("x".repeat(200)).length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
  });

  it("gives every base trait a distinct glyph and unknown traits the fallback mark", () => {
    const base = [
      "vapor",
      "surface",
      "iron",
      "force",
      "core",
      "artifact",
      "solitude",
      "pack",
      "deep",
    ];
    const glyphs = base.map((trait) => traitGlyph(trait));
    expect(new Set(glyphs).size).toBe(base.length);
    expect(glyphs.every((glyph) => glyph.length > 0)).toBe(true);
    expect(traitGlyph("Salvage Melt")).toBe("◆");
    expect(traitGlyph("")).toBe("◆");
    expect(base.every((trait) => isKnownTrait(trait))).toBe(true);
    expect(isKnownTrait("Salvage Melt")).toBe(false);
    expect(isKnownTrait("")).toBe(false);
  });

  it("uses getActionLabel for plugin/unknown actions and keeps base traits", () => {
    const state = arrivalState();
    const result = RequestDeck.arrive({
      state,
      nodeId: "res",
      actions: ["plugin:salvage"],
      viableActions: ["plugin:salvage"],
      chapter: null,
      templates: [],
      random: () => 0,
      getActionLabel: (id) => (id === "plugin:salvage" ? "Salvage Melt" : undefined),
    });
    expect(result?.request.trait).toBe("Salvage Melt");
    expect(result?.request.constraintTag).toBe("Salvage Melt");
    expect(result?.request.targetActionId).toBe("plugin:salvage");
    // Unknown action with no label falls back to action id.
    const fallback = RequestDeck.arrive({
      state,
      nodeId: "res",
      actions: ["plugin:other"],
      viableActions: ["plugin:other"],
      chapter: null,
      templates: [],
      random: () => 0,
    });
    expect(fallback?.request.trait).toBe("plugin:other");
    // Base trait wins over label.
    const base = RequestDeck.arrive({
      state,
      nodeId: "hunt",
      actions: ["hunt_solitary"],
      viableActions: ["hunt_solitary"],
      chapter: null,
      templates: [],
      random: () => 0,
      getActionLabel: () => "Wrong Label",
    });
    expect(base?.request.trait).toBe("solitude");
  });

  it("reads prototype-named traits, nodes and actions as plain strings", () => {
    for (const key of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect(traitLabel(key)).toBe(key);
    }
    const state = arrivalState();
    const arrived = RequestDeck.arrive({
      state,
      nodeId: "__proto__",
      actions: ["toString", "__proto__"],
      viableActions: ["toString", "__proto__"],
      chapter: null,
      templates: [],
      random: () => 0,
    });
    if (!arrived) throw new Error("expected arrive result");
    const { request, chapter } = arrived;
    expect(request.nodeId).toBe("__proto__");
    expect(request.problemTag).toBe("__proto__");
    expect(request.targetActionId).toBe("toString");
    expect(request.trait).toBe("toString");
    expect(request.constraintTag).toBe("toString");
    expect(chapter.problemTag).toBe("__proto__");
  });
});

describe("RequestDeck solvability matrix over real base data", () => {
  it("every base node at every tier and module state draws a match that stays affordable after Survey", () => {
    let cells = 0;
    for (const nodeId of BASE_NODES) {
      const node = REGISTRY.getNode(nodeId);
      if (!node) throw new Error(`missing node ${nodeId}`);
      for (let engineTier = 0; engineTier <= TEST_CONTENT.config.MAX_TIER; engineTier += 1) {
        for (let weaponTier = 0; weaponTier <= TEST_CONTENT.config.MAX_TIER; weaponTier += 1) {
          for (const module of MODULES) {
            const state = arrivalState({ engineTier, weaponTier, modules: module });
            const viable = postSurveyViable(state, nodeId);
            const label = `${nodeId} t${engineTier}/${weaponTier} ${module.join(",") || "none"}`;
            expect(viable.length, label).toBeGreaterThan(0);

            const { request } = arrive(state, nodeId, viable, null, () => 0.42);
            expect(viable, label).toContain(request.targetActionId);
            expect(request.direct, label).toBe(viable.length === 1);

            const fit = RequestDeck.judge(request, request.targetActionId);
            expect(fit, label).toEqual({ kind: "match" });

            // Independently pay Survey and confirm the target action quote is available.
            const post = structuredClone(state);
            post.energy -= node.exploreCost;
            post.realmRequest = request;
            const quote = resolveActionQuote({
              actionId: request.targetActionId,
              state: post,
              config: TEST_CONTENT.config,
              rules: DIFFICULTY.rules(post.difficulty),
              registry: REGISTRY,
            });
            expect(quote.menuTarget, label).toBeUndefined();
            expect(quote.available, label).toBe(true);
            expect(quote.fit, label).toEqual({ kind: "match" });
            cells += 1;
          }
        }
      }
    }
    expect(cells).toBe(
      BASE_NODES.length *
        (TEST_CONTENT.config.MAX_TIER + 1) *
        (TEST_CONTENT.config.MAX_TIER + 1) *
        MODULES.length,
    );
  });
});

describe("Voyage.viableAfterSurvey coverage", () => {
  it("applies Exoplating mitigation before testing Hull affordability", () => {
    const state = arrivalState({ energy: 5, hull: 2 });
    expect(postSurveyViable({ ...state, modules: [] }, "res")).not.toContain("res_drill");
    expect(postSurveyViable({ ...state, modules: ["Exoplating"] }, "res")).toContain("res_drill");
  });

  it("honors weapon-tier and yard-module requirements", () => {
    expect(postSurveyViable(arrivalState({ energy: 5, weaponTier: 1 }), "hunt")).not.toContain(
      "hunt_deep",
    );
    expect(postSurveyViable(arrivalState({ energy: 5, weaponTier: 2 }), "hunt")).toContain(
      "hunt_deep",
    );
    expect(postSurveyViable(arrivalState({ energy: 5 }), "maze")).not.toContain("maze_map_fuel");
    expect(
      postSurveyViable(arrivalState({ energy: 5, modules: ["Dimensional Map"] }), "maze"),
    ).toContain("maze_map_fuel");
  });

  it("applies difficulty Hull-damage and Hub-cost deltas", () => {
    const normal = arrivalState({ energy: 5, hull: 4, difficulty: "normal" });
    expect(postSurveyViable(normal, "res")).toContain("res_drill");
    expect(postSurveyViable({ ...normal, difficulty: "hard" }, "res")).not.toContain("res_drill");

    const hub = arrivalState({ energy: 5, flux: 4, difficulty: "normal" });
    expect(postSurveyViable(hub, "hub")).toEqual(expect.arrayContaining(["hub_rest", "hub_fuel"]));
    const hardHub = postSurveyViable({ ...hub, difficulty: "hard" }, "hub");
    expect(hardHub).not.toContain("hub_rest");
    expect(hardHub).not.toContain("hub_fuel");
  });
});

describe("RequestDeck.judge", () => {
  const request: RealmRequest = {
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
    templateKey: "unloaded-template",
  };

  it("matches the bound trait without randomness or template lookup", () => {
    expect(RequestDeck.judge(request, "res_drill")).toEqual({ kind: "match" });
    expect(RequestDeck.judge(request, "res_siphon")).toEqual({ kind: "mismatch", trait: "iron" });
    expect(RequestDeck.judge(request, "res_harvest")).toEqual({ kind: "mismatch", trait: "iron" });
    expect(RequestDeck.judge(request, "unknown_action")).toEqual({ kind: "unfit" });
  });

  it("returns unfit for null or already-resolved requests", () => {
    expect(RequestDeck.judge(null, "res_drill")).toEqual({ kind: "unfit" });
    expect(RequestDeck.judge({ ...request, status: "resolved" }, "res_drill")).toEqual({
      kind: "unfit",
    });
  });
});

describe("RequestDeck chapter chain and close", () => {
  const state = arrivalState();

  it("persists the problem and rotates actor keys along the participant chain", () => {
    const first = arrive(state, "hunt", ["hunt_solitary"], null, () => 0, [
      { key: "tpl-1", actorKey: "kora", targetKey: "beast" },
    ]);
    expect(first.request.actorKey).toBe("kora");
    expect(first.request.targetKey).toBe("beast");
    expect(first.request.templateKey).toBe("tpl-1");

    const second = arrive(state, "res", ["res_siphon"], first.chapter, () => 0);
    expect(second.request.problemTag).toBe(first.request.problemTag);
    expect(second.request.step).toBe(2);
    expect(second.request.actorKey).toBe("beast");
    expect(second.request.targetKey).toBeNull();
    expect(second.request.templateKey).toBeNull();
    expect(second.chapter.lastActorKey).toBe("beast");
    expect(second.chapter.lastTargetKey).toBeNull();

    // No prior target left: the next actor reuses the prior actor key.
    const third = arrive(state, "hunt", ["hunt_solitary"], second.chapter, () => 0);
    expect(third.request.step).toBe(3);
    expect(third.request.actorKey).toBe("beast");
    expect(third.request.problemTag).toBe(first.request.problemTag);
  });

  it("closes a chapter into a bounded summary without mutating its inputs", () => {
    const chapter: ChapterState = {
      problemTag: "beasts",
      step: 3,
      resolved: 2,
      lastActorKey: "beast",
      lastTargetKey: null,
    };
    const request: RealmRequest = {
      nodeId: "hunt",
      problemTag: "beasts",
      constraintTag: "solitude",
      trait: "solitude",
      targetActionId: "hunt_solitary",
      direct: true,
      status: "open",
      step: 3,
      actorKey: "beast",
      targetKey: null,
      templateKey: null,
    };
    const chapterBefore = structuredClone(chapter);
    const requestBefore = structuredClone(request);
    expect(RequestDeck.closeChapter(chapter, request)).toEqual({
      problemTag: "beasts",
      stepsTotal: 3,
      stepsResolved: 2,
      lastNodeId: "hunt",
      lastTrait: "solitude",
    });
    expect(chapter).toEqual(chapterBefore);
    expect(request).toEqual(requestBefore);
  });

  it("bounds hostile chapter counters and tags on close", () => {
    const summary = RequestDeck.closeChapter(
      {
        problemTag: "p".repeat(200),
        step: Number.MAX_SAFE_INTEGER,
        resolved: -5,
        lastActorKey: null,
        lastTargetKey: null,
      },
      {
        nodeId: "n".repeat(200),
        problemTag: "p",
        constraintTag: "t",
        trait: "t".repeat(200),
        targetActionId: "a",
        direct: true,
        status: "open",
        step: Number.MAX_SAFE_INTEGER,
        actorKey: null,
        targetKey: null,
        templateKey: null,
      },
    );
    expect(summary.problemTag.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
    expect(summary.lastNodeId?.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
    expect(summary.lastTrait?.length).toBeLessThanOrEqual(MAX_REQUEST_TAG_CHARS);
    expect(summary.stepsTotal).toBe(MAX_CHAPTER_STEPS);
    expect(summary.stepsResolved).toBe(0);
    expect(RequestDeck.closeChapter(null, null)).toEqual({
      problemTag: "none",
      stepsTotal: 0,
      stepsResolved: 0,
      lastNodeId: null,
      lastTrait: null,
    });
  });

  it("reports an open final request as an unresolved step", () => {
    const summary = RequestDeck.closeChapter(
      {
        problemTag: "beasts",
        step: 2,
        resolved: 1,
        lastActorKey: "beast",
        lastTargetKey: null,
      },
      {
        nodeId: "hunt",
        problemTag: "beasts",
        constraintTag: "deep",
        trait: "deep",
        targetActionId: "hunt_deep",
        direct: true,
        status: "open",
        step: 3,
        actorKey: "beast",
        targetKey: null,
        templateKey: null,
      },
    );
    expect(summary.stepsTotal).toBe(3);
    expect(summary.stepsResolved).toBe(1);
    expect(
      RequestDeck.closeChapter(
        {
          problemTag: "beasts",
          step: 2,
          resolved: 99,
          lastActorKey: null,
          lastTargetKey: null,
        },
        null,
      ).stepsResolved,
    ).toBe(2);
  });
});
