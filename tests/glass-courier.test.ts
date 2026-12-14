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
const STORAGE_KEY = "logged-branches";

type Listener = (payload: unknown) => void;

function fireTrigger(service: StorylineService, trigger: StoryTrigger | undefined): void {
  if (!trigger) return;
  if (trigger.event === "afterAction") {
    service.handleEvent("afterAction", { actionId: trigger.actionId, success: true });
  } else if (trigger.event === "afterMission") {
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

function mountPlugin(storage = new Map<string, unknown>()) {
  const definitions: RegisteredStoryline[] = [];
  const listeners = new Map<string, Listener[]>();
  const logs: string[] = [];
  const api = {
    on: (event: string, fn: Listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), fn]);
    },
    registerAction: () => {},
    registerNode: () => {},
    registerStoryline: (def: RegisteredStoryline) => {
      definitions.push(def);
    },
    registerCutscene: () => {},
    grant: vi.fn(async () => ({ ok: false as const, reason: "narrative-only" })),
    state: () => ({ phase: "IDLE" }),
    log: (msg: unknown) => {
      logs.push(String(msg));
    },
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, value);
        return true;
      },
    },
  };
  glassCourier.mount(api as unknown as Parameters<typeof glassCourier.mount>[0]);
  return { definitions, listeners, logs, storage, grant: api.grant };
}

async function fireMission(listeners: Map<string, Listener[]>, missionId: string) {
  for (const fn of listeners.get("afterMission") ?? []) fn({ missionId });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function fireAction(listeners: Map<string, Listener[]>, actionId: string, success = true) {
  for (const fn of listeners.get("afterAction") ?? []) fn({ actionId, success });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe("glass-courier manifest and bundle", () => {
  it("declares a permission-free API v5 narrative plugin", () => {
    const parsed = parseManifest(manifest);
    expect(parsed).toMatchObject({
      id: PLUGIN_ID,
      name: "Glass Courier",
      version: "1.0.0",
      minApi: 5,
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
  it("registers a valid definition using real actions and missions", () => {
    const { definitions } = mountPlugin();
    expect(definitions).toHaveLength(1);
    const definition = validateStoryline(definitions[0]);
    expect(definition).not.toBeNull();
    if (!definition) return;

    expect(definition.start).toEqual({ event: "afterMission", missionId: "supply_delivery" });
    const first = definition.nodes.find((node) => node.id === definition.first);
    expect(first?.choices).toHaveLength(2);
    const triggers = (first?.choices ?? []).map(
      (choice) => definition.nodes.find((node) => node.id === choice.next)?.trigger,
    );
    expect(triggers).toContainEqual({ event: "afterMission", missionId: "vip_escort" });
    expect(triggers).toContainEqual({ event: "afterAction", actionId: "hub_rest", success: true });

    const missions = new Set(Object.keys(TEST_CONTENT.missions));
    const actions = new Set(Object.keys(TEST_CONTENT.actions));
    for (const trigger of [definition.start, ...triggers]) {
      if (!trigger) continue;
      if (trigger.event === "afterMission") expect(missions.has(trigger.missionId)).toBe(true);
      if (trigger.event === "afterAction") expect(actions.has(trigger.actionId)).toBe(true);
    }
  });

  it("resolves both branches from their real events", () => {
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
      expect(branch?.choices).toHaveLength(1);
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

      // An unrelated event never starts the story.
      service.handleEvent("afterAction", { actionId: "hub_rest", success: true });
      expect(scenes).toHaveLength(0);
      fireTrigger(service, definition.start);
      expect(scenes.map((scene) => scene.node.id)).toEqual([first.id]);

      choices[0]?.(choiceIndex);
      const key = `${PLUGIN_ID}:${definition.id}`;
      expect(voyage.state.storyProgress[key]?.waiting).toBe(true);
      service.handleEvent("afterJump", { jumpCount: 2 });
      expect(scenes).toHaveLength(1);
      fireTrigger(service, branch.trigger);
      expect(scenes.at(-1)?.node.id).toBe(branch.id);

      choices[1]?.(0);
      expect(service.journal()[0]).toMatchObject({ status: "complete", pluginId: PLUGIN_ID });
      expect(voyage.state.storyProgress[key]?.trace).toEqual([
        { nodeId: first.id, choiceId: choice.id },
        { nodeId: branch.id, choiceId: branch.choices[0]?.id },
      ]);
    }
  });

  it("logs each branch once and remembers it across a remount", async () => {
    const first = mountPlugin();
    await fireMission(first.listeners, "vip_escort");
    await fireMission(first.listeners, "vip_escort");
    expect(first.logs).toEqual([
      "glass-courier: Sable escorted the marked crate; the consignee signed in silence.",
    ]);
    expect(first.storage.get(STORAGE_KEY)).toEqual(["vip_escort"]);

    const second = mountPlugin(first.storage);
    await fireMission(second.listeners, "vip_escort");
    expect(second.logs).toEqual([]);
    await fireAction(second.listeners, "hub_rest");
    expect(second.logs).toEqual([
      "glass-courier: Sable repaired the depot sign-lamp; the yard glowed through the night.",
    ]);
    expect(first.grant).not.toHaveBeenCalled();
    expect(second.grant).not.toHaveBeenCalled();
  });
});
