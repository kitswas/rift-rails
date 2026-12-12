import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMentorTutorial,
  createTutorial,
  MENTOR_SEEN_KEY,
  TUTORIAL_PLUGIN_ID,
} from "../src/game/tutorial";
import type { MentorDeps, TutorialDeps } from "../src/game/tutorial";
import type { SaveState } from "../src/game/types";
import { ENABLED_KEY } from "../src/game/pluginSettings";

function makeDeps(overrides: Partial<TutorialDeps> = {}) {
  const host = {
    isPluginActive: vi.fn().mockReturnValueOnce(false).mockReturnValue(true),
    loadZip: vi.fn(async () => ({ id: TUTORIAL_PLUGIN_ID })),
    waitUntilReady: vi.fn(async () => {}),
    disable: vi.fn(),
  };
  const refresh = vi.fn();
  const fetchZip = vi.fn(async () => new ArrayBuffer(8));
  return {
    host,
    refresh,
    fetchZip,
    bundledPluginsReady: async () => [],
    ...overrides,
  } as unknown as TutorialDeps & {
    host: typeof host;
    refresh: typeof refresh;
    fetchZip: typeof fetchZip;
  };
}

describe("createTutorial", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("loads the bundled zip without persisting tutorial membership", async () => {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(["other"]));
    const deps = makeDeps();
    const tutorial = createTutorial(deps);
    await tutorial.loadTutorialPlugin();
    expect(deps.host.loadZip).toHaveBeenCalledTimes(1);
    expect(deps.host.waitUntilReady).toHaveBeenCalledWith(TUTORIAL_PLUGIN_ID);
    expect(JSON.parse(localStorage.getItem(ENABLED_KEY)!)).toEqual(["other"]);
    expect(deps.refresh).toHaveBeenCalled();
  });

  it("skips the load when the tutorial plugin is already active", async () => {
    const deps = makeDeps();
    deps.host.isPluginActive.mockReset();
    deps.host.isPluginActive.mockReturnValue(true);
    const tutorial = createTutorial(deps);
    await tutorial.loadTutorialPlugin();
    expect(deps.host.loadZip).not.toHaveBeenCalled();
  });

  it("rejects a zip whose manifest carries the wrong plugin id", async () => {
    const deps = makeDeps();
    deps.host.loadZip.mockResolvedValue({ id: "impostor" });
    const tutorial = createTutorial(deps);
    await expect(tutorial.loadTutorialPlugin()).rejects.toThrow("invalid tutorial plugin package");
  });
});

describe("createMentorTutorial", () => {
  const mentors: ReturnType<typeof createMentorTutorial>[] = [];
  afterEach(() => {
    for (const mentor of mentors.splice(0)) mentor.disable();
  });

  function makeMentor() {
    document.body.innerHTML = `
      <div id="game-container">
        <section id="mentor-panel" hidden>
          <img src="assets/corvus.svg" alt="" />
          <p id="mentor-request"></p>
          <p id="mentor-reaction" hidden></p>
          <p><span id="mentor-step"></span></p>
        </section>
        <button id="btn-explore"></button>
        <button id="btn-travel"></button>
        <div id="encounter-choices">
          <button data-act-id="hub_mission">Visit the mission board</button>
          <button data-mission-id="corvus-tutorial:escort-corvus">Escort Master Corvus</button>
          <button data-mission-id="supply_run">The Old Supply Line</button>
          <button data-act-id="res_siphon">Siphon Vapors</button>
          <button data-act-id="hub_yard">Visit the depot</button>
          <button data-act-id="hub_yard_module">Browse modules</button>
          <button data-yard-id="astro">Astrolabe</button>
        </div>
      </div>`;
    const state = {
      jumpCount: 1,
      phase: "IDLE",
      isSurveyed: false,
      energy: 2,
      fuel: 5,
      flux: 0,
      rep: 0,
      mission: null,
      completedMissions: [] as string[],
      seenCutscenes: [] as string[],
    } as unknown as SaveState;
    const listeners = new Map<string, (payload: unknown) => void>();
    const store = new Map<string, string>();
    const deps: MentorDeps = {
      voyage: { getSnapshot: () => ({ ...state }) },
      bus: { on: (event, cb) => listeners.set(event, cb) },
      storage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => void store.set(key, value),
        removeItem: (key) => void store.delete(key),
      },
      highlightClass: "tutorial-highlight",
    };
    const emit = (event: string): void => listeners.get(event)?.({});
    const mentor = createMentorTutorial(deps);
    mentors.push(mentor);
    return { mentor, state, emit, store };
  }

  it("walks survey -> board with highlight moving and locks off-path controls", () => {
    const { mentor, state, emit } = makeMentor();
    mentor.enable();
    expect(document.getElementById("mentor-panel")?.hidden).toBe(false);
    expect(document.getElementById("mentor-request")?.textContent).toContain(
      "The Crucible needs Fuel",
    );
    expect(document.getElementById("btn-explore")?.classList.contains("tutorial-highlight")).toBe(
      true,
    );
    expect(document.getElementById("mentor-skip")).toBeNull();
    expect(document.getElementById("btn-explore")?.hasAttribute("inert")).toBe(false);
    expect(document.getElementById("btn-travel")?.hasAttribute("inert")).toBe(true);
    expect(document.querySelector('[data-act-id="hub_mission"]')?.hasAttribute("inert")).toBe(true);

    state.isSurveyed = true;
    state.phase = "ENCOUNTER";
    emit("onEnter");
    expect(document.getElementById("mentor-request")?.textContent).toContain("Mission Board");
    expect(document.getElementById("mentor-reaction")?.textContent).toContain("Hardly inspiring");
    expect(
      document
        .querySelector('[data-act-id="hub_mission"]')
        ?.classList.contains("tutorial-highlight"),
    ).toBe(true);
    expect(document.getElementById("btn-explore")?.hasAttribute("inert")).toBe(true);
    expect(document.querySelector('[data-act-id="hub_mission"]')?.hasAttribute("inert")).toBe(
      false,
    );
  });

  it("gates the board to the escort at waypoint 1 and expires it after", () => {
    const { mentor, state } = makeMentor();
    mentor.enable();
    expect(mentor.boardVisible("corvus-tutorial:escort-corvus", state)).toBe(true);
    expect(mentor.boardVisible("supply_run", state)).toBe(false);
    state.jumpCount = 2;
    expect(mentor.boardVisible("corvus-tutorial:escort-corvus", state)).toBe(false);
    expect(mentor.boardVisible("supply_run", state)).toBe(true);
  });

  it("does not finish on escort payout before the depot steps", () => {
    const { mentor, state, emit, store } = makeMentor();
    mentor.enable();
    state.completedMissions = ["corvus-tutorial:escort-corvus"];
    emit("onEnter");
    expect(document.getElementById("mentor-panel")?.hidden).toBe(false);
    expect(document.getElementById("mentor-request")?.textContent).toContain(
      "The Crucible needs Fuel",
    );
    expect(store.get(MENTOR_SEEN_KEY)).not.toBe("1");
  });

  it("does not finish at the Astrolabe screen until the module is bought", () => {
    const { mentor, state, emit, store } = makeMentor();
    mentor.enable();

    state.isSurveyed = true;
    emit("onEnter");

    state.phase = "MISSION_BOARD";
    emit("onEnter");

    state.mission = {
      id: "corvus-tutorial:escort-corvus",
      label: "Escort Master Corvus",
      steps: ["res", "res", "hunt"],
      index: 0,
      rewardFlux: 10,
      rewardRep: 1,
    };
    emit("onEnter");

    // Each jump clears the survey; each siphon is measured against the last
    // checkpoint, so the harness mirrors the real sequence.
    state.jumpCount = 2;
    state.isSurveyed = false;
    emit("onEnter");
    state.isSurveyed = true;
    emit("onEnter");
    state.fuel = 10;
    emit("onEnter");

    state.jumpCount = 3;
    state.isSurveyed = false;
    emit("onEnter");
    state.isSurveyed = true;
    emit("onEnter");
    state.fuel = 15;
    emit("onEnter");

    state.jumpCount = 4;
    state.isSurveyed = false;
    emit("onEnter");
    state.isSurveyed = true;
    emit("onEnter");

    state.jumpCount = 5;
    state.isSurveyed = false;
    emit("onEnter");
    state.isSurveyed = true;
    emit("onEnter");

    state.phase = "YARD_ROOT";
    emit("onEnter");
    state.phase = "YARD_CATEGORY";
    emit("onEnter");

    // The removed short-circuit completed at the old 6-Flux payout, before any
    // purchase. Standing at the depot is not buying, even with the exact price.
    state.flux = 6;
    state.module = "None";
    emit("onEnter");
    expect(document.getElementById("mentor-request")?.textContent).toContain("Buy the Astrolabe");
    expect(store.get(MENTOR_SEEN_KEY)).not.toBe("1");

    state.flux = 10;
    emit("onEnter");
    expect(document.getElementById("mentor-request")?.textContent).toContain("Buy the Astrolabe");
    expect(store.get(MENTOR_SEEN_KEY)).not.toBe("1");

    state.module = "Astrolabe";
    emit("onEnter");
    expect(document.getElementById("mentor-step")?.textContent).toBe("Tutorial complete");
    expect(store.get(MENTOR_SEEN_KEY)).toBe("1");
  });

  it("blocks unload only while the tutorial is unfinished", () => {
    const { mentor } = makeMentor();
    mentor.enable();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);

    mentor.disable();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  });

  it("never shows for legacy wp5-seen saves", () => {
    const { mentor, state } = makeMentor();
    state.seenCutscenes = ["wp5"];
    mentor.enable();
    expect(document.getElementById("mentor-panel")?.hidden).toBe(true);
    expect(mentor.boardVisible("supply_run", state)).toBe(true);
  });

  it("never expires steps by waypoint window", () => {
    const { mentor, state, emit } = makeMentor();
    mentor.enable();
    state.jumpCount = 3;
    emit("onEnter");
    expect(document.getElementById("mentor-request")?.textContent).toContain(
      "The Crucible needs Fuel",
    );
  });

  it("force-enables despite legacy wp5-seen saves for replay", () => {
    const { mentor, state } = makeMentor();
    state.seenCutscenes = ["wp5"];
    mentor.enable({ force: true });
    expect(document.getElementById("mentor-panel")?.hidden).toBe(false);
  });
});
