import { describe, expect, it } from "vitest";
import { ConduitDeck } from "../src/game/conduit";
import { CutsceneEngine } from "../src/game/cutscene";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import type { StoryScene } from "../src/game/storyline";
import type { Phase } from "../src/game/types";
import { Voyage } from "../src/game/voyage";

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

function makeScene(choiceCount = 2): StoryScene {
  return {
    pluginId: "fixture-plugin",
    storyId: "lost-lantern",
    title: "The Lost Lantern",
    node: {
      id: "signal",
      actor: "Rail Signal",
      verb: "calls",
      target: "the locomotive",
      outcome: "the Conductor chooses",
      text: "A lantern flickers beyond the fog.",
      choices: [
        { id: "answer", label: "Answer", next: null },
        ...(choiceCount === 2 ? [{ id: "pass", label: "Pass", next: null }] : []),
      ],
    },
  };
}

function makeEngine(
  voyage: Voyage,
  registry: Registry = new Registry(),
  transitionTo: (phase: Phase) => boolean = (phase) => {
    voyage.setPhase(phase);
    return true;
  },
  logs: { text: string; cls?: string }[] = [],
): CutsceneEngine {
  const ids = {
    gameContainer: "game-container",
    cutsceneOverlay: "cutscene-overlay",
    cutsceneChain: "cutscene-chain",
    cutsceneProgress: "cutscene-progress",
    cutsceneBody: "cutscene-body",
    cutsceneSpeaker: "cutscene-speaker",
    cutscenePortrait: "cutscene-portrait",
    cutsceneBtnA: "cutscene-btn-a",
    cutsceneBtnB: "cutscene-btn-b",
    btnExplore: "btn-explore",
    locationName: "location-name",
  };
  document.body.innerHTML = Object.entries(ids)
    .map(([key, id]) => {
      const tag = ["cutsceneBtnA", "cutsceneBtnB"].includes(key)
        ? "button"
        : key === "cutscenePortrait"
          ? "img"
          : "div";
      return `<${tag} id="${id}"></${tag}>`;
    })
    .join("");
  const overlay = document.getElementById("cutscene-overlay");
  if (overlay) overlay.hidden = true;
  return new CutsceneEngine({
    registry,
    voyage,
    transitionTo,
    log: (text, cls) => logs.push({ text, ...(cls === undefined ? {} : { cls }) }),
    sound: { playDialogueChime: () => {} },
    refs: {
      get: (key) => document.getElementById(ids[key as keyof typeof ids] ?? ""),
      getActiveElement: () => document.activeElement,
    },
  });
}

const WP3 = {
  id: "test-plugin:scene",
  beats: [{ text: "Waypoint three.", choiceA: "Continue", choiceB: "" }],
};

function makeRegistryWith(id: string, cutscene: typeof WP3): Registry {
  const registry = new Registry();
  registry.registerCutscene(id, cutscene);
  return registry;
}

describe("interactive story dialogue", () => {
  it("falls back to IDLE when the interrupted phase cannot resume", () => {
    const voyage = makeVoyage();
    voyage.setPhase("ENCOUNTER");
    const engine = makeEngine(voyage, new Registry(), (phase) => {
      if (phase === "ENCOUNTER" && voyage.getPhase() === "DIALOGUE") return false;
      voyage.setPhase(phase);
      return true;
    });

    engine.playStory(makeScene(), () => {});
    engine.advance(0);

    expect(voyage.getPhase()).toBe("IDLE");
  });

  it("recognizes legacy unnamespaced cutscene saves", () => {
    const engine = makeEngine(makeVoyage());
    expect(engine.hasSeen("fixture-plugin:wp1", ["wp1"])).toBe(true);
  });

  it("routes the selected button to the story and does not mark it seen", () => {
    const voyage = makeVoyage();
    const engine = makeEngine(voyage);
    let selected = -1;
    engine.playStory(makeScene(), (choiceIndex) => {
      selected = choiceIndex;
    });

    expect(document.getElementById("cutscene-speaker")?.textContent).toBe(
      "Rail Signal // The Lost Lantern",
    );
    expect((document.getElementById("cutscene-btn-b") as HTMLButtonElement).hidden).toBe(false);
    expect((document.getElementById("cutscene-portrait") as HTMLImageElement).hidden).toBe(true);
    document.getElementById("cutscene-btn-a")?.focus();
    engine.trapFocus(new KeyboardEvent("keydown", { key: "Tab" }));
    expect(document.activeElement?.id).toBe("cutscene-btn-b");
    engine.trapFocus(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true }));
    expect(document.activeElement?.id).toBe("cutscene-btn-a");
    engine.advance(1);

    expect(selected).toBe(1);
    expect(voyage.state.seenCutscenes).toEqual([]);
    expect(document.getElementById("cutscene-overlay")?.hidden).toBe(true);
  });

  it("hides unused second choice", () => {
    const engine = makeEngine(makeVoyage());
    engine.playStory(makeScene(1), () => {});
    expect((document.getElementById("cutscene-btn-b") as HTMLButtonElement).hidden).toBe(true);
  });

  it("chooses B from the keyboard", () => {
    const engine = makeEngine(makeVoyage());
    let selected = -1;
    engine.playStory(makeScene(), (choiceIndex) => {
      selected = choiceIndex;
    });
    engine.trapFocus(new KeyboardEvent("keydown", { key: "b" }));
    expect(selected).toBe(1);
    expect(document.getElementById("cutscene-overlay")?.hidden).toBe(true);
  });

  it("ignores B when only A is shown and chooses A from the keyboard", () => {
    const engine = makeEngine(makeVoyage());
    let selected = -1;
    engine.playStory(makeScene(1), (choiceIndex) => {
      selected = choiceIndex;
    });
    engine.trapFocus(new KeyboardEvent("keydown", { key: "b" }));
    expect(selected).toBe(-1);
    expect(document.getElementById("cutscene-overlay")?.hidden).toBe(false);
    engine.trapFocus(new KeyboardEvent("keydown", { key: "a" }));
    expect(selected).toBe(0);
    expect(document.getElementById("cutscene-overlay")?.hidden).toBe(true);
  });

  it("renders the actor-verb-target chain line and logs it as backlog", () => {
    const logs: { text: string; cls?: string }[] = [];
    const engine = makeEngine(makeVoyage(), new Registry(), undefined, logs);
    engine.playStory(makeScene(), () => {});

    const chain = document.getElementById("cutscene-chain") as HTMLElement;
    expect(chain.textContent).toBe("Rail Signal calls the locomotive: the Conductor chooses");
    expect(chain.hidden).toBe(false);
    expect(logs).toContainEqual({
      text: "Rail Signal calls the locomotive: the Conductor chooses",
      cls: "log-lore",
    });
    expect(document.querySelectorAll("button:not([hidden])")).toHaveLength(2);

    engine.advance(0);
    expect(chain.hidden).toBe(true);
  });

  it("keeps the chain line hidden for non-story cutscenes", () => {
    const engine = makeEngine(
      makeVoyage(),
      makeRegistryWith("test:scene", { ...WP3, id: "test:scene" }),
    );
    engine.play("test:scene");
    expect((document.getElementById("cutscene-chain") as HTMLElement).hidden).toBe(true);
  });

  it("dismisses active plugin dialogue without applying a stale choice", () => {
    const engine = makeEngine(makeVoyage());
    let selected = false;
    engine.playStory(makeScene(), () => {
      selected = true;
    });
    engine.cancelPluginScenes("fixture-plugin");

    expect(engine.activeCutscene).toBeNull();
    expect(document.getElementById("cutscene-overlay")?.hidden).toBe(true);
    expect(selected).toBe(false);
  });
});
