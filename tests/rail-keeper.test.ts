// @ts-expect-error - @types/node is not installed in this repo (see tests/field-repair.test.ts)
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import manifest from "../packages/rail-keeper/manifest.json";
import railKeeper from "../packages/rail-keeper/main";
import { ConduitDeck } from "../src/game/conduit";
import { TEST_CONTENT } from "./helpers/content";
import { isCompatible, parseManifest } from "../src/game/manifest";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import { StorylineService, validateStoryline } from "../src/game/storyline";
import type { StoryScene, StoryTrigger } from "../src/game/storyline";
import { Voyage } from "../src/game/voyage";
import type { RegisteredMission, RegisteredStoryline } from "../src/game/workerProtocol";

const PLUGIN_ID = "rail-keeper";
const STORAGE_KEY = "logged-branches";

type Listener = (payload: unknown) => void;

function actionIdOf(trigger: StoryTrigger | undefined): string | null {
  return trigger?.event === "afterAction" ? trigger.actionId : null;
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
  const missions: RegisteredMission[] = [];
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
    registerMission: (def: RegisteredMission) => {
      missions.push(def);
    },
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
  railKeeper.mount(api as unknown as Parameters<typeof railKeeper.mount>[0]);
  return { definitions, missions, listeners, logs, storage, grant: api.grant };
}

async function fire(listeners: Map<string, Listener[]>, actionId: string, success = true) {
  for (const fn of listeners.get("afterAction") ?? []) fn({ actionId, success });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe("rail-keeper manifest and bundle", () => {
  it("declares a permission-free API v5 narrative plugin", () => {
    const parsed = parseManifest(manifest);
    expect(parsed).toMatchObject({
      id: PLUGIN_ID,
      name: "Rail Keeper",
      version: "1.1.0",
      minApi: 5,
      entry: "main.js",
      permissions: [],
    });
    expect(isCompatible(parsed)).toBe(true);
  });

  it("ships the manifest and entry in its bundled zip", async () => {
    const zip = await JSZip.loadAsync(readFileSync("public/plugins/rail-keeper.zip"));
    expect(Object.keys(zip.files).sort()).toEqual(["main.js", "manifest.json"]);
    const manifestText = await zip.file("manifest.json")?.async("string");
    expect(parseManifest(JSON.parse(manifestText ?? "{}"))).toEqual(parseManifest(manifest));
  });
});

describe("rail-keeper mission", () => {
  it("registers a board mission that walks real base nodes", () => {
    const { missions } = mountPlugin();
    expect(missions).toHaveLength(1);
    const mission = missions[0];
    expect(mission).toMatchObject({
      id: "keepers-round",
      repReq: 0,
      rewardFlux: 6,
      rewardRep: 1,
    });
    const real = new Set(Object.keys(TEST_CONTENT.nodes));
    for (const step of mission?.steps ?? []) expect(real.has(step)).toBe(true);
  });
});

describe("rail-keeper storyline", () => {
  it("registers a valid definition using real action IDs", () => {
    const { definitions } = mountPlugin();
    expect(definitions).toHaveLength(1);
    const definition = validateStoryline(definitions[0]);
    expect(definition).not.toBeNull();
    if (!definition) return;

    const real = new Set(Object.keys(TEST_CONTENT.actions));
    const startId = actionIdOf(definition.start);
    expect(startId).not.toBeNull();
    expect(real.has(startId ?? "")).toBe(true);
    expect(definition.nodes).toHaveLength(3);

    const first = definition.nodes.find((node) => node.id === definition.first);
    expect(first?.choices).toHaveLength(2);
    const branchIds = (first?.choices ?? []).map((choice) => {
      const branch = definition.nodes.find((node) => node.id === choice.next);
      expect(branch?.trigger).toEqual({
        event: "afterAction",
        actionId: expect.any(String),
        success: true,
      });
      const id = actionIdOf(branch?.trigger);
      expect(real.has(id ?? "")).toBe(true);
      return id;
    });
    expect(new Set([startId, ...branchIds]).size).toBe(3);
  });

  it("resolves both branches from afterAction events", () => {
    const { definitions } = mountPlugin();
    const definition = validateStoryline(definitions[0]);
    expect(definition).not.toBeNull();
    if (!definition) return;
    const first = definition.nodes.find((node) => node.id === definition.first);
    const startId = actionIdOf(definition.start);
    expect(first).toBeDefined();
    expect(startId).not.toBeNull();
    if (!first || !startId) return;

    for (const [choiceIndex, choice] of first.choices.entries()) {
      const branch = definition.nodes.find((node) => node.id === choice.next);
      const branchId = actionIdOf(branch?.trigger);
      expect(branch).toBeDefined();
      expect(branchId).not.toBeNull();
      expect(branch?.choices).toHaveLength(1);
      if (!branch || !branchId) continue;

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

      service.handleEvent("afterAction", { actionId: startId, success: false });
      expect(scenes).toHaveLength(0);
      service.handleEvent("afterAction", { actionId: startId, success: true });
      expect(scenes.map((scene) => scene.node.id)).toEqual([first.id]);

      choices[0]?.(choiceIndex);
      const key = `${PLUGIN_ID}:${definition.id}`;
      expect(voyage.state.storyProgress[key]?.waiting).toBe(true);
      service.handleEvent("afterAction", { actionId: branchId, success: false });
      expect(scenes).toHaveLength(1);
      service.handleEvent("afterAction", { actionId: branchId, success: true });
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
    await fire(first.listeners, "res_drill", false);
    expect(first.logs).toEqual([]);
    await fire(first.listeners, "res_drill");
    await fire(first.listeners, "res_drill");
    expect(first.logs).toEqual([
      "rail-keeper: Halden drilled the splintered tie; the old oath holds.",
    ]);
    expect(first.storage.get(STORAGE_KEY)).toEqual(["res_drill"]);

    const second = mountPlugin(first.storage);
    await fire(second.listeners, "res_drill");
    expect(second.logs).toEqual([]);
    await fire(second.listeners, "res_siphon");
    expect(second.logs).toEqual([
      "rail-keeper: Halden siphoned the vapor vent; he keeps his watch.",
    ]);
    expect(first.grant).not.toHaveBeenCalled();
    expect(second.grant).not.toHaveBeenCalled();
  });
});
