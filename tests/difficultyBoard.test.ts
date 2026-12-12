import { describe, expect, it } from "vitest";
import { GAME_DATA } from "../src/game/data";
import type { DifficultyPreset } from "../src/game/types";
import { describeDifficulty } from "../src/ui/difficulty";

const config = GAME_DATA.config;

describe("describeDifficulty", () => {
  it("shows no lines for Normal", () => {
    expect(describeDifficulty(GAME_DATA.difficulties.normal, config)).toEqual([]);
  });

  it("lists Easy's boosts with no Hull row", () => {
    const lines = describeDifficulty(GAME_DATA.difficulties.easy, config);
    expect(lines.map((line) => line.label)).toEqual([
      "Starting Fuel",
      "Hunt win chance",
      "Hub service cost",
      "Sector mix",
    ]);
    expect(lines[0]).toMatchObject({ value: "+3", tone: "boon" });
    expect(lines[1]).toMatchObject({ value: "+30%", tone: "boon" });
    expect(lines[2]).toMatchObject({ value: "-1 Flux", tone: "boon" });
    expect(lines[3]).toMatchObject({ value: "4 Supply Sites / 3 Wilds / 2 Ruins", tone: "boon" });
  });

  it("lists Hard's penalties", () => {
    const lines = describeDifficulty(GAME_DATA.difficulties.hard, config);
    expect(lines.map((line) => line.label)).toEqual([
      "Starting Fuel",
      "Hunt win chance",
      "Hazard Hull damage",
      "Hub service cost",
      "Desperate Measure cost",
    ]);
    expect(lines.map((line) => line.value)).toEqual(["-3", "-10%", "+1", "+1 Flux", "+1 Hull"]);
    for (const line of lines) expect(line.tone).toBe("penalty");
  });

  it("hides a zero hunt delta", () => {
    const preset: DifficultyPreset = { id: "normal", label: "Normal", huntWinRateDelta: 0 };
    expect(describeDifficulty(preset, config)).toEqual([]);
  });

  it("clamps starting hull to the hull ceiling", () => {
    const preset: DifficultyPreset = { id: "easy", label: "Easy", startHull: 500 };
    expect(describeDifficulty(preset, config)).toEqual([]);
  });

  it("hides a hunt delta below the display resolution", () => {
    const preset: DifficultyPreset = { id: "normal", label: "Normal", huntWinRateDelta: 0.0004 };
    expect(describeDifficulty(preset, config)).toEqual([]);
  });

  it("keeps a small non-zero hunt delta visible", () => {
    const preset: DifficultyPreset = { id: "normal", label: "Normal", huntWinRateDelta: 0.004 };
    expect(describeDifficulty(preset, config)).toEqual([
      expect.objectContaining({ label: "Hunt win chance", value: "+0.4%" }),
    ]);
  });

  it("writes full aria sentences", () => {
    expect(
      describeDifficulty(GAME_DATA.difficulties.easy, config).map((line) => line.aria),
    ).toEqual([
      "Starting Fuel: 3 more than Standard.",
      "Hunt win chance: 30 percent higher than Standard.",
      "Hub service cost: 1 Flux lower than Standard.",
      "Sector mix: Supply Sites +1, Ruins -1 versus Standard.",
    ]);
    expect(
      describeDifficulty(GAME_DATA.difficulties.hard, config).map((line) => line.aria),
    ).toEqual([
      "Starting Fuel: 3 less than Standard.",
      "Hunt win chance: 10 percent lower than Standard.",
      "Hazard Hull damage: 1 higher than Standard.",
      "Hub service cost: 1 Flux higher than Standard.",
      "Desperate Measure cost: 1 Hull higher than Standard.",
    ]);
  });
});
