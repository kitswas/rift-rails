import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import { migratePayload } from "../src/game/archive";
import { StorylineService, validateStoryline } from "../src/game/storyline";
import type { StoryScene } from "../src/game/storyline";
import { Voyage } from "../src/game/voyage";

const story = {
  id: "lost-lantern",
  title: "The Lost Lantern",
  description: "A signal asks for an answer.",
  start: { event: "afterJump", jumpCount: 2 },
  first: "signal",
  nodes: [
    {
      id: "signal",
      actor: "Rail Signal",
      verb: "calls",
      target: "the locomotive",
      outcome: "the Conductor chooses whether to answer",
      text: "A lantern flickers beyond the fog.",
      choices: [
        { id: "answer", label: "Answer", next: "answer" },
        { id: "pass", label: "Pass", next: "pass" },
      ],
    },
    {
      id: "answer",
      actor: "Conductor",
      verb: "answers",
      target: "the signal",
      outcome: "a stranded traveler receives a route home",
      text: "A voice sends one final coordinate.",
      trigger: { event: "afterAction", actionId: "res_harvest", success: true },
      choices: [{ id: "record", label: "Record it", next: null }],
    },
    {
      id: "pass",
      actor: "Conductor",
      verb: "passes",
      target: "the signal",
      outcome: "the unknown light disappears",
      text: "The lantern dims behind the train.",
      choices: [{ id: "continue", label: "Continue", next: null }],
    },
  ],
};

function makeVoyage() {
  const conduit = new ConduitDeck({
    runway: TEST_CONTENT.runway,
    sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
    waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
    adjectives: TEST_CONTENT.procedural.adjectives,
    nouns: TEST_CONTENT.procedural.nouns,
    random: () => 0.5,
  });
  conduit.init();
  return new Voyage(
    new Registry(),
    TEST_CONTENT.config,
    conduit,
    new DifficultyModule({ presets: TEST_CONTENT.difficulties, config: TEST_CONTENT.config }),
  );
}

describe("storyline definitions", () => {
  it("accepts a reachable branching story", () => {
    expect(validateStoryline(story)).toMatchObject({ id: "lost-lantern", first: "signal" });
  });

  it("accepts afterMissionComplete as a start trigger", () => {
    expect(
      validateStoryline({
        ...story,
        start: { event: "afterMissionComplete", missionId: "supply_run" },
      }),
    ).not.toBeNull();
  });

  it("requires safe phases for on-enter triggers", () => {
    expect(
      validateStoryline({ ...story, start: { event: "onEnter", phase: "IDLE" } }),
    ).not.toBeNull();
    expect(
      validateStoryline({ ...story, start: { event: "onEnter", phase: "YARD_ROOT" } }),
    ).toBeNull();
    expect(validateStoryline({ ...story, start: { event: "onEnter" } })).toBeNull();
  });

  it("rejects missing targets, cycles, and unreachable nodes", () => {
    expect(
      validateStoryline({
        ...story,
        nodes: [{ ...story.nodes[0], choices: [{ id: "bad", label: "Bad", next: "missing" }] }],
      }),
    ).toBeNull();
    expect(
      validateStoryline({
        ...story,
        nodes: [{ ...story.nodes[0], choices: [{ id: "loop", label: "Loop", next: "signal" }] }],
      }),
    ).toBeNull();
    expect(
      validateStoryline({ ...story, nodes: [...story.nodes, { ...story.nodes[2], id: "orphan" }] }),
    ).toBeNull();
  });

  it("loads old saves without storyline progress", () => {
    const oldSave = makeVoyage().serialize() as unknown as Record<string, unknown>;
    delete oldSave["storyProgress"];
    expect(migratePayload(oldSave)?.storyProgress).toEqual({});
  });
});

describe("storyline progression", () => {
  it("ignores events before start(), then presents on the next matching event", () => {
    const voyage = makeVoyage();
    const scenes: StoryScene[] = [];
    const service = new StorylineService(
      voyage,
      {
        show: (scene) => scenes.push(scene),
      },
      TEST_CONTENT.text,
    );
    service.register("fixture-plugin", story);
    service.handleEvent("afterJump", { jumpCount: 2 });
    expect(scenes).toHaveLength(0);
    service.start();
    service.handleEvent("afterJump", { jumpCount: 2 });
    expect(scenes.map((scene) => scene.node.id)).toEqual(["signal"]);
  });

  it("auto-starts, waits for matching game event, branches, and records the path", () => {
    const voyage = makeVoyage();
    const scenes: StoryScene[] = [];
    const choices: ((index: number) => void)[] = [];
    const service = new StorylineService(
      voyage,
      {
        show: (scene, choose) => {
          scenes.push(scene);
          choices.push(choose);
        },
      },
      TEST_CONTENT.text,
    );
    service.register("fixture-plugin", story);
    service.start();

    service.handleEvent("afterJump", { jumpCount: 1 });
    expect(scenes).toHaveLength(0);
    service.handleEvent("afterJump", { jumpCount: 2 });
    expect(scenes.map((scene) => scene.node.id)).toEqual(["signal"]);
    choices[0]?.(0);
    expect(voyage.state.storyProgress["fixture-plugin:lost-lantern"]?.waiting).toBe(true);

    service.handleEvent("afterAction", { actionId: "res_harvest", success: false });
    expect(scenes).toHaveLength(1);
    service.handleEvent("afterAction", { actionId: "res_harvest", success: true });
    expect(scenes.map((scene) => scene.node.id)).toEqual(["signal", "answer"]);
    choices[1]?.(0);
    expect(service.journal()[0]).toMatchObject({ status: "complete" });
    expect(service.journal()[0]?.trace.map((entry) => entry.choiceId)).toEqual([
      "answer",
      "record",
    ]);
  });

  it("starts on mission completion, not on acceptance", () => {
    const voyage = makeVoyage();
    const scenes: StoryScene[] = [];
    const service = new StorylineService(
      voyage,
      {
        show: (scene) => scenes.push(scene),
      },
      TEST_CONTENT.text,
    );
    service.register("fixture-plugin", {
      ...story,
      start: { event: "afterMissionComplete", missionId: "supply_run" },
    });
    service.start();

    service.handleEvent("afterMission", { missionId: "supply_run" });
    expect(scenes).toHaveLength(0);
    service.handleEvent("afterMissionComplete", { missionId: "other" });
    expect(scenes).toHaveLength(0);
    service.handleEvent("afterMissionComplete", { missionId: "supply_run" });
    expect(scenes.map((scene) => scene.node.id)).toEqual(["signal"]);
  });

  it("defers a triggered scene until the game enters a dialogue-safe phase", () => {
    const voyage = makeVoyage();
    voyage.setPhase("YARD_ROOT");
    const scenes: StoryScene[] = [];
    const service = new StorylineService(
      voyage,
      {
        show: (scene) => scenes.push(scene),
      },
      TEST_CONTENT.text,
    );
    service.register("fixture-plugin", story);
    service.start();
    service.handleEvent("afterJump", { jumpCount: 2 });
    expect(scenes).toHaveLength(0);

    voyage.setPhase("ENCOUNTER");
    service.handleEvent("onEnter", { phase: "ENCOUNTER" });
    expect(scenes.map((scene) => scene.node.id)).toEqual(["signal"]);
  });

  it("resumes an unfinished scene after save and plugin re-registration", () => {
    const voyage = makeVoyage();
    const first = new StorylineService(voyage, { show: () => {} }, TEST_CONTENT.text);
    first.register("fixture-plugin", story);
    first.start();
    first.handleEvent("afterJump", { jumpCount: 2 });
    const saved = voyage.serialize();

    const resumedVoyage = makeVoyage();
    resumedVoyage.loadState(saved);
    const resumedScenes: StoryScene[] = [];
    const resumed = new StorylineService(
      resumedVoyage,
      {
        show: (scene) => resumedScenes.push(scene),
      },
      TEST_CONTENT.text,
    );
    resumed.register("fixture-plugin", story);
    resumed.start();
    expect(resumedScenes.map((scene) => scene.node.id)).toEqual(["signal"]);
  });

  it("serializes the selected branch and its outcome trace", () => {
    const voyage = makeVoyage();
    const service = new StorylineService(voyage, { show: () => {} }, TEST_CONTENT.text);
    service.register("fixture-plugin", story);
    service.start();
    service.handleEvent("afterJump", { jumpCount: 2 });
    service.choose("fixture-plugin", "lost-lantern", 1);
    service.choose("fixture-plugin", "lost-lantern", 0);

    const saved = voyage.serialize();
    expect(saved.storyProgress["fixture-plugin:lost-lantern"]).toMatchObject({
      status: "complete",
      trace: [
        { nodeId: "signal", choiceId: "pass" },
        { nodeId: "pass", choiceId: "continue" },
      ],
    });
  });

  it("retains completed progress when a plugin is disabled and re-enabled", () => {
    const voyage = makeVoyage();
    const service = new StorylineService(voyage, { show: () => {} }, TEST_CONTENT.text);
    service.register("fixture-plugin", story);
    service.start();
    service.handleEvent("afterJump", { jumpCount: 2 });
    service.choose("fixture-plugin", "lost-lantern", 1);
    service.choose("fixture-plugin", "lost-lantern", 0);
    service.removePlugin("fixture-plugin");
    service.register("fixture-plugin", story);
    expect(service.journal()[0]).toMatchObject({ status: "complete" });
  });

  it("marks only pending action triggers with a guaranteed matching outcome", () => {
    const voyage = makeVoyage();
    const scenes: StoryScene[] = [];
    const service = new StorylineService(
      voyage,
      { show: (scene) => scenes.push(scene) },
      TEST_CONTENT.text,
    );
    service.register("fixture-plugin", {
      ...story,
      start: { event: "afterAction", actionId: "res_harvest", success: true },
    });
    expect(service.marksActionScene("res_harvest", null)).toBe(false);
    service.start();
    expect(service.marksActionScene("res_harvest", null)).toBe(true);
    expect(service.marksActionScene("res_harvest", 1)).toBe(true);
    expect(service.marksActionScene("res_harvest", 0.5)).toBe(false);
    expect(service.marksActionScene("other", null)).toBe(false);

    service.handleEvent("afterAction", { actionId: "res_harvest", success: true });
    expect(scenes).toHaveLength(1);
    expect(service.marksActionScene("res_harvest", null)).toBe(false);

    service.choose("fixture-plugin", "lost-lantern", 0);
    expect(service.marksActionScene("res_harvest", null)).toBe(true);
    service.handleEvent("afterAction", { actionId: "res_harvest", success: true });
    expect(scenes).toHaveLength(2);
    expect(service.marksActionScene("res_harvest", null)).toBe(false);
    service.choose("fixture-plugin", "lost-lantern", 0);
    expect(service.marksActionScene("res_harvest", null)).toBe(false);
  });

  it("handles any-outcome and failure-only action triggers", () => {
    const anyOutcome = new StorylineService(makeVoyage(), { show: () => {} }, TEST_CONTENT.text);
    anyOutcome.register("fixture-plugin", {
      ...story,
      id: "any-outcome",
      start: { event: "afterAction", actionId: "res_harvest" },
    });
    anyOutcome.start();
    expect(anyOutcome.marksActionScene("res_harvest", 0.5)).toBe(true);

    const failure = new StorylineService(makeVoyage(), { show: () => {} }, TEST_CONTENT.text);
    failure.register("fixture-plugin", {
      ...story,
      id: "failure-only",
      start: { event: "afterAction", actionId: "res_harvest", success: false },
    });
    failure.start();
    expect(failure.marksActionScene("res_harvest", null)).toBe(false);
    expect(failure.marksActionScene("res_harvest", 0.5)).toBe(false);
    expect(failure.marksActionScene("res_harvest", 0)).toBe(true);
  });

  it("marks mission acceptance triggers but not mission-completion triggers", () => {
    const accepted = new StorylineService(makeVoyage(), { show: () => {} }, TEST_CONTENT.text);
    accepted.register("fixture-plugin", {
      ...story,
      id: "accept",
      start: { event: "afterMission", missionId: "supply_delivery" },
    });
    accepted.start();
    expect(accepted.marksMissionScene("supply_delivery")).toBe(true);
    expect(accepted.marksMissionScene("supply_run")).toBe(false);
    accepted.handleEvent("afterMission", { missionId: "supply_delivery" });
    expect(accepted.marksMissionScene("supply_delivery")).toBe(false);

    const completed = new StorylineService(makeVoyage(), { show: () => {} }, TEST_CONTENT.text);
    completed.register("fixture-plugin", {
      ...story,
      id: "complete",
      start: { event: "afterMissionComplete", missionId: "supply_run" },
    });
    completed.start();
    expect(completed.marksMissionScene("supply_run")).toBe(false);
  });

  it("abandons stop-scoped waiting branches on a Rift Jump without presenting them", () => {
    const voyage = makeVoyage();
    const scenes: StoryScene[] = [];
    const service = new StorylineService(
      voyage,
      { show: (scene) => scenes.push(scene) },
      TEST_CONTENT.text,
    );
    service.register("fixture-plugin", story);
    service.start();
    service.handleEvent("afterJump", { jumpCount: 2 });
    service.choose("fixture-plugin", "lost-lantern", 0);
    const key = "fixture-plugin:lost-lantern";
    expect(voyage.state.storyProgress[key]?.waiting).toBe(true);
    expect(service.journal()[0]).toMatchObject({
      status: "active",
      pendingTrigger: { event: "afterAction", actionId: "res_harvest", success: true },
    });
    expect(service.marksActionScene("res_harvest", null)).toBe(true);

    service.handleEvent("afterJump", { jumpCount: 3 });
    expect(voyage.state.storyProgress[key]).toMatchObject({
      status: "abandoned",
      waiting: false,
      trace: [{ nodeId: "signal", choiceId: "answer" }],
    });
    expect(service.journal()[0]).toMatchObject({
      status: "abandoned",
      step: null,
      pendingTrigger: null,
    });
    expect(scenes).toHaveLength(1);
    expect(service.marksActionScene("res_harvest", null)).toBe(false);

    service.handleEvent("afterAction", { actionId: "res_harvest", success: true });
    expect(scenes).toHaveLength(1);
    expect(voyage.state.storyProgress[key]?.status).toBe("abandoned");
  });

  it("keeps afterMissionComplete and afterJump waits active across jumps", () => {
    const missionStory = {
      ...story,
      id: "mission-wait",
      nodes: story.nodes.map((node) =>
        node.id === "answer"
          ? {
              ...node,
              trigger: { event: "afterMissionComplete" as const, missionId: "supply_run" },
            }
          : node,
      ),
    };
    const missionVoyage = makeVoyage();
    const missionScenes: StoryScene[] = [];
    const missionService = new StorylineService(
      missionVoyage,
      { show: (scene) => missionScenes.push(scene) },
      TEST_CONTENT.text,
    );
    missionService.register("fixture-plugin", missionStory);
    missionService.start();
    missionService.handleEvent("afterJump", { jumpCount: 2 });
    missionService.choose("fixture-plugin", "mission-wait", 0);
    missionService.handleEvent("afterJump", { jumpCount: 3 });
    expect(missionVoyage.state.storyProgress["fixture-plugin:mission-wait"]?.status).toBe("active");
    expect(missionService.journal()[0]?.pendingTrigger).toEqual({
      event: "afterMissionComplete",
      missionId: "supply_run",
    });
    missionService.handleEvent("afterMissionComplete", { missionId: "supply_run" });
    expect(missionScenes.map((scene) => scene.node.id)).toEqual(["signal", "answer"]);

    const jumpStory = {
      ...story,
      id: "jump-wait",
      nodes: story.nodes.map((node) =>
        node.id === "answer"
          ? { ...node, trigger: { event: "afterJump" as const, jumpCount: 4 } }
          : node,
      ),
    };
    const jumpVoyage = makeVoyage();
    const jumpScenes: StoryScene[] = [];
    const jumpService = new StorylineService(
      jumpVoyage,
      { show: (scene) => jumpScenes.push(scene) },
      TEST_CONTENT.text,
    );
    jumpService.register("fixture-plugin", jumpStory);
    jumpService.start();
    jumpService.handleEvent("afterJump", { jumpCount: 2 });
    jumpService.choose("fixture-plugin", "jump-wait", 0);
    jumpService.handleEvent("afterJump", { jumpCount: 3 });
    expect(jumpVoyage.state.storyProgress["fixture-plugin:jump-wait"]?.status).toBe("active");
    jumpService.handleEvent("afterJump", { jumpCount: 4 });
    expect(jumpVoyage.state.storyProgress["fixture-plugin:jump-wait"]?.status).toBe("active");
    expect(jumpScenes.map((scene) => scene.node.id)).toEqual(["signal", "answer"]);
  });

  it("abandons afterMission branches on a jump but leaves unstarted stories waiting", () => {
    const voyage = makeVoyage();
    const service = new StorylineService(voyage, { show: () => {} }, TEST_CONTENT.text);
    service.register("fixture-plugin", {
      ...story,
      id: "mission-branch",
      start: { event: "afterJump", jumpCount: 2 },
      nodes: story.nodes.map((node) =>
        node.id === "answer"
          ? { ...node, trigger: { event: "afterMission" as const, missionId: "supply_run" } }
          : node,
      ),
    });
    service.register("fixture-plugin", {
      ...story,
      id: "unstarted",
      start: { event: "afterMission", missionId: "supply_delivery" },
    });
    service.start();
    service.handleEvent("afterJump", { jumpCount: 2 });
    service.choose("fixture-plugin", "mission-branch", 0);
    service.handleEvent("afterJump", { jumpCount: 3 });
    expect(voyage.state.storyProgress["fixture-plugin:mission-branch"]?.status).toBe("abandoned");
    expect(voyage.state.storyProgress["fixture-plugin:unstarted"]).toBeUndefined();
    expect(service.journal().find((entry) => entry.storyId === "unstarted")?.status).toBe(
      "waiting",
    );
  });
});
