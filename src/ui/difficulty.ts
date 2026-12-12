// Difficulty preset descriptions: one source of truth for the departure board.
import type { DifficultyPreset, GameConfig } from "../game/types";

/** How a modifier reads at a glance: helps the player or hurts them. */
export type DifficultyTone = "boon" | "penalty";

/** One human-readable modifier row for a difficulty card. */
export interface DifficultyLine {
  label: string;
  value: string;
  tone: DifficultyTone;
  aria: string;
}

type PresetField = Exclude<keyof DifficultyPreset, "id" | "label">;
type Describer = (preset: DifficultyPreset, config: GameConfig) => DifficultyLine | null;

/** Signed integer using an ASCII hyphen-minus, optionally suffixed. */
function formatDelta(delta: number, suffix = ""): string {
  return `${delta > 0 ? "+" : ""}${delta}${suffix}`;
}

/** Boon above zero, penalty below zero. Zero is never passed. */
function toneForDelta(delta: number): DifficultyTone {
  return delta > 0 ? "boon" : "penalty";
}

/** "3 more than Normal." / "6 less than Normal." */
function compareToNormal(delta: number): string {
  return `${Math.abs(delta)} ${delta > 0 ? "more" : "less"} than Normal.`;
}

/** A start-resource row, hidden when the preset leaves the value alone. */
function resourceLine(label: string, delta: number): DifficultyLine | null {
  if (delta === 0) return null;
  return {
    label,
    value: formatDelta(delta),
    tone: toneForDelta(delta),
    aria: `${label}: ${compareToNormal(delta)}`,
  };
}

// One entry per preset field: adding a field to DifficultyPreset fails
// typecheck until its modifier is described here.
const DESCRIBERS: Record<PresetField, Describer> = {
  startFuel: (preset, config) =>
    resourceLine("Starting Fuel", (preset.startFuel ?? config.START_FUEL) - config.START_FUEL),
  startHull: (preset, config) =>
    resourceLine(
      "Starting Hull",
      Math.min(config.MAX_HULL, preset.startHull ?? config.MAX_HULL) - config.MAX_HULL,
    ),
  huntWinRateDelta: (preset) => {
    // One decimal is the display resolution; anything smaller would read as 0%.
    const percent = Math.round((preset.huntWinRateDelta ?? 0) * 1000) / 10;
    if (percent === 0) return null;
    return {
      label: "Hunt win chance",
      value: formatDelta(percent, "%"),
      tone: toneForDelta(percent),
      aria: `Hunt win chance: ${Math.abs(percent)} percent ${
        percent > 0 ? "higher" : "lower"
      } than Normal.`,
    };
  },
};

/** Modifier lines for a difficulty preset, in a fixed display order. */
export function describeDifficulty(preset: DifficultyPreset, config: GameConfig): DifficultyLine[] {
  const lines: DifficultyLine[] = [];
  for (const describe of Object.values(DESCRIBERS)) {
    const line = describe(preset, config);
    if (line) lines.push(line);
  }
  return lines;
}
