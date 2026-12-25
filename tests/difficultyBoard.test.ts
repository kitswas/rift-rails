import { describe, expect, it } from "vitest";
import { TEST_CONTENT } from "./helpers/content";
import type { DifficultyPreset } from "../src/game/types";
import { describeDifficulty } from "../src/ui/difficulty";

const config = TEST_CONTENT.config;

describe("describeDifficulty", () => {
  it("shows only the calibrated hunt delta for Normal", () => {
    expect(
      describeDifficulty(TEST_CONTENT.difficulties.normal, config, TEST_CONTENT.sectorPoolCounts),
    ).toEqual([expect.objectContaining({ label: "Hunt win chance", value: "+21%", tone: "boon" })]);
  });

  it("lists Easy's boosts with no Hull row", () => {
    const lines = describeDifficulty(
      TEST_CONTENT.difficulties.easy,
      config,
      TEST_CONTENT.sectorPoolCounts,
    );
    expect(lines.map((line) => line.label)).toEqual([
      "Starting Fuel",
      "Hunt win chance",
      "Hub repairs & fuel",
      "Burner plating cost",
      "Sector mix",
    ]);
    expect(lines[0]).toMatchObject({ value: "+3", tone: "boon" });
    expect(lines[1]).toMatchObject({ value: "+19%", tone: "boon" });
    expect(lines[2]).toMatchObject({ value: "-1 Flux", tone: "boon" });
    expect(lines[3]).toMatchObject({ value: "+1 Hull", tone: "penalty" });
    expect(lines[4]).toMatchObject({ value: "4 Supply Sites / 3 Wilds / 2 Ruins", tone: "boon" });
  });

  it("lists Hard's penalties", () => {
    const lines = describeDifficulty(
      TEST_CONTENT.difficulties.hard,
      config,
      TEST_CONTENT.sectorPoolCounts,
    );
    expect(lines.map((line) => line.label)).toEqual([
      "Starting Fuel",
      "Hunt win chance",
      "Hazard Hull damage",
      "Hub repairs & fuel",
    ]);
    expect(lines.map((line) => line.value)).toEqual(["-5", "-25%", "+2", "+4 Flux"]);
    for (const line of lines) expect(line.tone).toBe("penalty");
  });

  it("describes a partial sector mix against the full baseline", () => {
    const preset: DifficultyPreset = {
      id: "normal",
      label: "Standard",
      sectorPoolCounts: { hunt: 1 },
    };
    expect(describeDifficulty(preset, config, TEST_CONTENT.sectorPoolCounts)).toEqual([
      expect.objectContaining({
        label: "Sector mix",
        value: "3 Supply Sites / 1 Wilds / 3 Ruins",
        tone: "boon",
      }),
    ]);
  });

  it("describes a non-zero Burner plating delta", () => {
    const preset: DifficultyPreset = {
      id: "normal",
      label: "Standard",
      burnerHullCostDelta: 2,
    };
    expect(describeDifficulty(preset, config, TEST_CONTENT.sectorPoolCounts)).toEqual([
      expect.objectContaining({
        label: "Burner plating cost",
        value: "+2 Hull",
        tone: "penalty",
      }),
    ]);
  });

  it("hides a zero hunt delta", () => {
    const preset: DifficultyPreset = { id: "normal", label: "Normal", huntWinRateDelta: 0 };
    expect(describeDifficulty(preset, config, TEST_CONTENT.sectorPoolCounts)).toEqual([]);
  });

  it("clamps starting hull to the hull ceiling", () => {
    const preset: DifficultyPreset = { id: "easy", label: "Easy", startHull: 500 };
    expect(describeDifficulty(preset, config, TEST_CONTENT.sectorPoolCounts)).toEqual([]);
  });

  it("hides a hunt delta below the display resolution", () => {
    const preset: DifficultyPreset = { id: "normal", label: "Normal", huntWinRateDelta: 0.0004 };
    expect(describeDifficulty(preset, config, TEST_CONTENT.sectorPoolCounts)).toEqual([]);
  });

  it("keeps a small non-zero hunt delta visible", () => {
    const preset: DifficultyPreset = { id: "normal", label: "Normal", huntWinRateDelta: 0.004 };
    expect(describeDifficulty(preset, config, TEST_CONTENT.sectorPoolCounts)).toEqual([
      expect.objectContaining({ label: "Hunt win chance", value: "+0.4%" }),
    ]);
  });

  it("writes full aria sentences", () => {
    expect(
      describeDifficulty(TEST_CONTENT.difficulties.easy, config, TEST_CONTENT.sectorPoolCounts).map(
        (line) => line.aria,
      ),
    ).toEqual([
      "Starting Fuel: 3 more than Standard.",
      "Hunt win chance: 19 percent higher than Standard.",
      "Hub repairs & fuel: 1 Flux lower than Standard.",
      "Burner plating cost: 1 Hull higher than Standard.",
      "Sector mix: Supply Sites +1, Ruins -1 versus Standard.",
    ]);
    expect(
      describeDifficulty(TEST_CONTENT.difficulties.hard, config, TEST_CONTENT.sectorPoolCounts).map(
        (line) => line.aria,
      ),
    ).toEqual([
      "Starting Fuel: 5 less than Standard.",
      "Hunt win chance: 25 percent lower than Standard.",
      "Hazard Hull damage: 2 higher than Standard.",
      "Hub repairs & fuel: 4 Flux higher than Standard.",
    ]);
  });
});
