// @ts-expect-error - @types/node is not installed in this repo (see tests/field-repair.test.ts)
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import manifest from "../packages/glass-courier/manifest.json";
import glassCourier from "../packages/glass-courier/main";
import { ConduitDeck } from "../src/game/conduit";
import { TEST_CONTENT } from "./helpers/content";
import { isCompatible, parseManifest } from "../src/game/manifest";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import { StorylineService, validateStoryline } from "../src/game/storyline";
import type { StoryScene, StoryTrigger } from "../src/game/storyline";
import { Voyage } from "../src/game/voyage";
import type { RegisteredStoryline } from "../src/game/workerProtocol";

const PLUGIN_ID = "glass-courier";

function fireTrigger(service: StorylineService, trigger: StoryTrigger | undefined): void {
  if (!trigger) return;
  if (trigger.event === "afterMission") {
    service.handleEvent("afterMission", { missionId: trigger.missionId });
  }
}

function makeVoyage(): Voyage {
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

function mountPlugin() {
  const definitions: RegisteredStoryline[] = [];
  const on = vi.fn();
  const log = vi.fn();
  const storageGet = vi.fn(async () => undefined);
  const storageSet = vi.fn(async () => true);
  const grant = vi.fn(async () => ({ ok: false as const, reason: "narrative-only" }));
  const api = {
    on,
    registerAction: () => {},
    registerNode: () => {},
    registerStoryline: (def: RegisteredStoryline) => {
      definitions.push(def);
    },
    registerCutscene: () => {},
    grant,
    state: () => ({ phase: "IDLE" }),
    log,
    storage: { get: storageGet, set: storageSet },
  };
  glassCourier.mount(api as unknown as Parameters<typeof glassCourier.mount>[0]);
  return { definitions, on, log, storageGet, storageSet, grant };
}

describe("glass-courier manifest and bundle", () => {
  it("declares a permission-free API v6 narrative plugin", () => {
    const parsed = parseManifest(manifest);
    expect(parsed).toMatchObject({
      id: PLUGIN_ID,
      name: "Glass Courier",
      version: "1.0.0",
      minApi: 6,
      entry: "main.js",
      permissions: [],
    });
    expect(isCompatible(parsed)).toBe(true);
  });

  it("ships the manifest and entry in its bundled zip", async () => {
    const zip = await JSZip.loadAsync(readFileSync("public/plugins/glass-courier.zip"));
    expect(Object.keys(zip.files).sort()).toEqual(["main.js", "manifest.json"]);
    const manifestText = await zip.file("manifest.json")?.async("string");
    expect(parseManifest(JSON.parse(manifestText ?? "{}"))).toEqual(parseManifest(manifest));
  });
});

describe("glass-courier storyline", () => {
  it("registers a mission-started story whose branches resolve immediately", () => {
    const { definitions } = mountPlugin();
    expect(definitions).toHaveLength(1);
    const definition = validateStoryline(definitions[0]);
    expect(definition).not.toBeNull();
    if (!definition) return;

    expect(definition.start).toEqual({ event: "afterMission", missionId: "supply_delivery" });
    const first = definition.nodes.find((node) => node.id === definition.first);
    expect(first?.choices).toHaveLength(2);
    for (const choice of first?.choices ?? []) {
      const branch = definition.nodes.find((node) => node.id === choice.next);
      expect(branch).toBeDefined();
      expect(branch?.trigger).toBeUndefined();
      expect(branch?.choices).toHaveLength(1);
    }
  });

  it("resolves both branches into their follow-up scene without extra events", () => {
    const { definitions } = mountPlugin();
    const definition = validateStoryline(definitions[0]);
    expect(definition).not.toBeNull();
    if (!definition) return;
    const first = definition.nodes.find((node) => node.id === definition.first);
    expect(first).toBeDefined();
    if (!first) return;

    for (const [choiceIndex, choice] of first.choices.entries()) {
      const branch = definition.nodes.find((node) => node.id === choice.next);
      expect(branch).toBeDefined();
      if (!branch) continue;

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
      service.register(PLUGIN_ID, definition);
      service.start();

      service.handleEvent("afterAction", { actionId: "hub_rest", success: true });
      expect(scenes).toHaveLength(0);
      fireTrigger(service, definition.start);
      expect(scenes.map((scene) => scene.node.id)).toEqual([first.id]);

      choices[0]?.(choiceIndex);
      const key = `${PLUGIN_ID}:${definition.id}`;
      expect(voyage.state.storyProgress[key]?.waiting).toBe(false);
      expect(scenes.map((scene) => scene.node.id)).toEqual([first.id, branch.id]);

      choices[1]?.(0);
      expect(service.journal()[0]).toMatchObject({ status: "complete", pluginId: PLUGIN_ID });
      expect(voyage.state.storyProgress[key]?.trace).toEqual([
        { nodeId: first.id, choiceId: choice.id },
        { nodeId: branch.id, choiceId: branch.choices[0]?.id },
      ]);
    }
  });

  it("registers no action or mission side-effect listeners", () => {
    const mounted = mountPlugin();
    expect(mounted.on).not.toHaveBeenCalled();
    expect(mounted.log).not.toHaveBeenCalled();
    expect(mounted.storageGet).not.toHaveBeenCalled();
    expect(mounted.storageSet).not.toHaveBeenCalled();
    expect(mounted.grant).not.toHaveBeenCalled();
  });
});
