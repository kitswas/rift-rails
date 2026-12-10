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
      <h1 id="wreck-title"></h1>
      <p id="wreck-cause"></p>
      <span id="wreck-waypoint"></span>
      <span id="wreck-build"></span>
      <span id="wreck-resources"></span>
      <button id="btn-new-voyage"></button>`;
  });

  it("summarizes the run and labels the restart", () => {
    renderWreck(
      {
        jumpCount: 12,
        engineTier: 2,
        weaponTier: 1,
        module: "Astrolabe",
        carriage: "None",
        crew: "Orc Gunner",
        hull: 0,
        fuel: 5,
        flux: 40,
        rep: 3,
      } as unknown as SaveState,
      false,
      "TRAIN WRECKED.",
    );
    expect(document.getElementById("wreck-title")?.textContent).toBe("TRAIN WRECKED");
    expect(document.getElementById("wreck-waypoint")?.textContent).toBe("Waypoint 12");
    expect(document.getElementById("wreck-build")?.textContent).toContain("Astrolabe");
    expect(document.getElementById("wreck-build")?.textContent).not.toContain("None");
    expect(document.getElementById("wreck-resources")?.textContent).toContain("Hull 0%");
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
      } as unknown as SaveState,
      true,
      "STRANDED.",
    );
    expect(document.getElementById("wreck-title")?.textContent).toBe("STRANDED");
    // Hull is points (8 of 20 max); the wreck screen speaks percent.
    expect(document.getElementById("wreck-resources")?.textContent).toContain("Hull 40%");
  });
});
