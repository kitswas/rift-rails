import { beforeEach, describe, expect, it } from "vitest";
import { appendLog, renderVitals, renderWreck } from "../src/ui/render";
import type { SaveState } from "../src/game/types";

describe("appendLog", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="story-log"></div>';
  });

  it("formats encounter titles without interpreting untrusted HTML", () => {
    appendLog('<b>Market:</b> <img src=x onerror="alert(1)">');
    const log = document.getElementById("story-log");
    expect(log?.querySelector("b")?.textContent).toBe("Market:");
    expect(log?.querySelector("img")).toBeNull();
    expect(log?.textContent).toBe('Market: <img src=x onerror="alert(1)">');
  });
});

describe("renderVitals", () => {
  beforeEach(() => {
    document.body.innerHTML = '<span id="stat-hull"></span>';
  });

  it("renders hull as a percent of max hull, not raw points", () => {
    const base = {
      jumpCount: 1,
      engineTier: 0,
      weaponTier: 0,
      dimId: "hub",
      dimName: "Hub",
    } as unknown as SaveState;
    renderVitals({ ...base, hull: 20 } as SaveState);
    expect(document.getElementById("stat-hull")?.textContent).toBe("100%");
    renderVitals({ ...base, hull: 10 } as SaveState);
    expect(document.getElementById("stat-hull")?.textContent).toBe("50%");
    renderVitals({ ...base, hull: 0 } as SaveState);
    expect(document.getElementById("stat-hull")?.textContent).toBe("0%");
  });
});

describe("renderWreck", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <p id="wreck-stamp" hidden>NEW BEST</p>
      <h1 id="wreck-title"></h1>
      <p id="wreck-cause"></p>
      <span id="wreck-waypoint"></span>
      <span id="wreck-build"></span>
      <span id="wreck-contracts"></span>
      <span id="wreck-storylines"></span>
      <span id="wreck-cutscenes"></span>
      <span id="wreck-realm"></span>
      <span id="wreck-difficulty"></span>
      <span id="wreck-hull"></span>
      <span id="wreck-fuel"></span>
      <span id="wreck-flux"></span>
      <span id="wreck-rep"></span>
      <div id="wreck-best-row" hidden><span id="wreck-best"></span></div>
      <span id="wreck-voyages"></span>
      <button id="btn-new-voyage"></button>`;
  });

  it("summarizes the run and labels the restart", () => {
    renderWreck(
      {
        jumpCount: 12,
        dimName: "Wilds",
        difficulty: "hard",
        engineTier: 2,
        weaponTier: 1,
        module: "Astrolabe",
        carriage: "None",
        crew: "Orc Gunner",
        hull: 0,
        fuel: 5,
        flux: 40,
        rep: 3,
        completedMissions: ["m1", "m2"],
        storyProgress: {
          alpha: { status: "complete" },
          beta: { status: "complete" },
          gamma: { status: "active" },
        },
        seenCutscenes: ["c1", "c2", "c3"],
      } as unknown as SaveState,
      false,
      "TRAIN WRECKED.",
      { bestWaypoint: 12, voyages: 1, newBest: true },
    );
    expect(document.getElementById("wreck-title")?.textContent).toBe("TRAIN WRECKED");
    expect(document.getElementById("wreck-waypoint")?.textContent).toBe("Waypoint 12");
    expect(document.getElementById("wreck-build")?.textContent).toContain("Astrolabe");
    expect(document.getElementById("wreck-build")?.textContent).not.toContain("None");
    expect(document.getElementById("wreck-contracts")?.textContent).toBe("2");
    expect(document.getElementById("wreck-storylines")?.textContent).toBe("2");
    expect(document.getElementById("wreck-cutscenes")?.textContent).toBe("3");
    // The dt carries the word Realm, so the wreck row shows the raw dimName only.
    expect(document.getElementById("wreck-realm")?.textContent).toBe("Wilds");
    expect(document.getElementById("wreck-difficulty")?.textContent).toBe("Hard");
    expect(document.getElementById("wreck-hull")?.textContent).toBe("0%");
    expect(document.getElementById("wreck-fuel")?.textContent).toBe("5");
    expect(document.getElementById("wreck-flux")?.textContent).toBe("40");
    expect(document.getElementById("wreck-rep")?.textContent).toBe("3");
    expect(document.getElementById("wreck-voyages")?.textContent).toBe("1");
    // Best equals final (12): the Best row stays hidden; the NEW BEST stamp shows instead.
    expect(document.getElementById("wreck-best-row")?.hidden).toBe(true);
    expect(document.getElementById("wreck-stamp")?.hidden).toBe(false);
    expect(document.getElementById("btn-new-voyage")?.textContent).toBe("NEW VOYAGE");
  });

  it("marks a stranding", () => {
    renderWreck(
      {
        jumpCount: 3,
        engineTier: 0,
        weaponTier: 0,
        module: "None",
        carriage: "None",
        crew: "None",
        hull: 8,
        fuel: 0,
        flux: 0,
        rep: 0,
        completedMissions: [],
        storyProgress: {},
        seenCutscenes: [],
      } as unknown as SaveState,
      true,
      "STRANDED.",
      { bestWaypoint: 20, voyages: 4, newBest: false },
    );
    expect(document.getElementById("wreck-title")?.textContent).toBe("STRANDED");
    // Hull is points (8 of 20 max); the wreck screen speaks percent.
    expect(document.getElementById("wreck-hull")?.textContent).toBe("40%");
    // Best (20) differs from final (3): the Best row shows; no new-best stamp.
    expect(document.getElementById("wreck-best-row")?.hidden).toBe(false);
    expect(document.getElementById("wreck-best")?.textContent).toBe("Waypoint 20");
    expect(document.getElementById("wreck-stamp")?.hidden).toBe(true);
    expect(document.getElementById("wreck-voyages")?.textContent).toBe("4");
    expect(document.getElementById("wreck-contracts")?.textContent).toBe("0");
    expect(document.getElementById("wreck-storylines")?.textContent).toBe("0");
    expect(document.getElementById("wreck-cutscenes")?.textContent).toBe("0");
  });
});
