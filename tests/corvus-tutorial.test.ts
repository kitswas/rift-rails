// @ts-expect-error - @types/node is not installed in this repo (see tests/e2e/plugins.spec.ts)
import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import corvusTutorial from "../packages/corvus-tutorial/main";
import { isCompatible, parseManifest } from "../src/game/manifest";
import { HOST_API_VERSION } from "../src/game/workerProtocol";
import type { PluginApi, RegisteredCutscene, RegisteredMission } from "../src/game/workerProtocol";

function mountCorvus() {
  const cutscenes: RegisteredCutscene[] = [];
  const missions: RegisteredMission[] = [];
  const api = {
    on: () => {},
    registerAction: () => {},
    registerNode: () => {},
    registerStoryline: () => {},
    registerCutscene: (def: RegisteredCutscene) => cutscenes.push(def),
    registerMission: (def: RegisteredMission) => missions.push(def),
    grant: async () => ({ ok: false as const, reason: "narrative-only" }),
    state: () => ({
      phase: "IDLE",
      jumpCount: 1,
      dimId: "hub",
      dimName: "Scrapyard Outpost",
      hull: 100,
      fuel: 10,
      flux: 0,
      rep: 0,
      energy: 2,
      engineTier: 0,
      weaponTier: 0,
      module: "None",
      carriage: "None",
      crew: "None",
      isSurveyed: false,
      seenCutscenes: [],
    }),
    log: () => {},
    storage: { get: async () => undefined, set: async () => true },
  } satisfies PluginApi;
  corvusTutorial.mount(api);
  return { cutscenes, missions };
}

describe("corvus-tutorial bundle", () => {
  it("ships a fresh-built manifest.json and tutorial content", async () => {
    const zip = await JSZip.loadAsync(readFileSync("public/plugins/corvus-tutorial.zip"));
    const names = Object.keys(zip.files).filter((name) => !zip.files[name]?.dir);
    expect(names.sort()).toEqual(["main.js", "manifest.json"]);

    const zippedManifest = await zip.file("manifest.json")?.async("text");
    const zippedMain = await zip.file("main.js")?.async("text");
    expect(zippedManifest).toBe(readFileSync("packages/corvus-tutorial/manifest.json", "utf8"));
    // main.js is esbuild output; CI enforces it matches the sources.
    expect(zippedMain).toContain("registerCutscene");
    expect(zippedMain).toContain("registerMission");
    expect(zippedMain).toContain("escort-corvus");
    for (const id of ["wp1", "wp2", "wp3", "wp4", "wp5"]) {
      expect(zippedMain).toContain(`"${id}"`);
    }

    const manifest = parseManifest(JSON.parse(zippedManifest ?? "{}"));
    expect(manifest.id).toBe("corvus-tutorial");
    expect(manifest.minApi).toBe(HOST_API_VERSION);
    expect(isCompatible(manifest)).toBe(true);
  });

  it("registers the escort as a one-shot mission matching the runway", () => {
    const { cutscenes, missions } = mountCorvus();
    expect(cutscenes.map((cut) => cut.id)).toEqual(["wp1", "wp2", "wp3", "wp4", "wp5"]);
    expect(missions).toHaveLength(1);
    expect(missions[0]).toMatchObject({
      id: "escort-corvus",
      steps: ["res", "res", "hunt"],
      costFuel: 0,
      rewardFlux: 6,
      rewardRep: 1,
      once: true,
    });
    // wp1 must send the player to the board before the first jump.
    expect(cutscenes[0]?.beats[1]?.text).toContain("Mission Board");
    expect(cutscenes[0]?.beats[1]?.text).toContain("accept my escort");
  });
});
