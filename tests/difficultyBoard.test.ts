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
    expect(lines.map((line) => line.label)).toEqual(["Starting Fuel", "Hunt win chance"]);
    expect(lines[0]).toMatchObject({ value: "+3", tone: "boon" });
    expect(lines[1]).toMatchObject({ value: "+10%", tone: "boon" });
  });

  it("lists Hard's penalties", () => {
    const lines = describeDifficulty(GAME_DATA.difficulties.hard, config);
    expect(lines.map((line) => line.label)).toEqual([
      "Starting Fuel",
      "Starting Hull",
      "Hunt win chance",
    ]);
    expect(lines.map((line) => line.value)).toEqual(["-3", "-6", "-10%"]);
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
      "Starting Fuel: 3 more than Normal.",
      "Hunt win chance: 10 percent higher than Normal.",
    ]);
    expect(
      describeDifficulty(GAME_DATA.difficulties.hard, config).map((line) => line.aria),
    ).toEqual([
      "Starting Fuel: 3 less than Normal.",
      "Starting Hull: 6 less than Normal.",
      "Hunt win chance: 10 percent lower than Normal.",
    ]);
  });
});
