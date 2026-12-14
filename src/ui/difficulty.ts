// Difficulty preset descriptions: one source of truth for the departure board.
import type { DeepReadonly, DifficultyPreset, DimId, GameConfig } from "../game/types";

/** How a modifier reads at a glance: helps the player or hurts them. */
export type DifficultyTone = "boon" | "penalty";

/** One human-readable modifier row for a difficulty card. */
export interface DifficultyLine {
  label: string;
  value: string;
  tone: DifficultyTone;
  aria: string;
}

type PresetField = Exclude<keyof DifficultyPreset, "id" | "label" | "identity">;
type BaselineSectorCounts = Partial<Record<DimId, number>>;
type Describer = (
  preset: DeepReadonly<DifficultyPreset>,
  config: DeepReadonly<GameConfig>,
  baseline: DeepReadonly<BaselineSectorCounts>,
) => DifficultyLine | null;

/** Signed integer using an ASCII hyphen-minus, optionally suffixed. */
function formatDelta(delta: number, suffix = ""): string {
  return `${delta > 0 ? "+" : ""}${delta}${suffix}`;
}

/** Boon above zero, penalty below zero. Zero is never passed. */
function toneForDelta(delta: number): DifficultyTone {
  return delta > 0 ? "boon" : "penalty";
}

/** "3 more than Standard." / "6 less than Standard." */
function compareToStandard(delta: number): string {
  return `${Math.abs(delta)} ${delta > 0 ? "more" : "less"} than Standard.`;
}

/** A start-resource row, hidden when the preset leaves the value alone. */
function resourceLine(label: string, delta: number): DifficultyLine | null {
  if (delta === 0) return null;
  return {
    label,
    value: formatDelta(delta),
    tone: toneForDelta(delta),
    aria: `${label}: ${compareToStandard(delta)}`,
  };
}

/** A cost row: positive always hurts, unlike a resource gain. */
function costLine(label: string, delta: number, suffix = ""): DifficultyLine | null {
  if (delta === 0) return null;
  return {
    label,
    value: formatDelta(delta, suffix),
    tone: delta > 0 ? "penalty" : "boon",
    aria: `${label}: ${Math.abs(delta)}${suffix} ${delta > 0 ? "higher" : "lower"} than Standard.`,
  };
}

const SECTOR_LABELS: Record<string, string> = {
  res: "Supply Sites",
  hunt: "Wilds",
  maze: "Ruins",
};

function sectorLabel(id: string): string {
  return SECTOR_LABELS[id] ?? id;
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
      } than Standard.`,
    };
  },
  hullDamageDelta: (preset) => costLine("Hazard Hull damage", preset.hullDamageDelta ?? 0),
  hubCostDelta: (preset) => costLine("Hub repairs & fuel", preset.hubCostDelta ?? 0, " Flux"),
  desperateHullCostDelta: (preset) =>
    costLine("Desperate Measure cost", preset.desperateHullCostDelta ?? 0, " Hull"),
  sectorPoolCounts: (preset, _config, baseline) => {
    const counts = preset.sectorPoolCounts;
    if (!counts) return null;
    const entries = [...new Set([...Object.keys(baseline), ...Object.keys(counts)])].map((id) => ({
      id,
      count: counts[id] ?? baseline[id] ?? 0,
      base: baseline[id] ?? 0,
    }));
    const deltas = entries.filter((entry) => entry.count !== entry.base);
    if (deltas.length === 0) return null;
    const value = entries.map(({ id, count }) => `${count} ${sectorLabel(id)}`).join(" / ");
    const aria = deltas
      .map(({ id, count, base }) => `${sectorLabel(id)} ${formatDelta(count - base)}`)
      .join(", ");
    // More Supply Sites or fewer Wilds/Ruins is easier; the sum keeps mixed changes honest.
    const score = deltas.reduce(
      (sum, { id, count, base }) => sum + (id === "res" ? count - base : base - count),
      0,
    );
    return {
      label: "Sector mix",
      value,
      tone: score >= 0 ? "boon" : "penalty",
      aria: `Sector mix: ${aria} versus Standard.`,
    };
  },
};

/** Modifier lines for a difficulty preset, in a fixed display order. */
export function describeDifficulty(
  preset: DeepReadonly<DifficultyPreset>,
  config: DeepReadonly<GameConfig>,
  baseline: DeepReadonly<BaselineSectorCounts>,
): DifficultyLine[] {
  const lines: DifficultyLine[] = [];
  for (const describe of Object.values(DESCRIBERS)) {
    const line = describe(preset, config, baseline);
    if (line) lines.push(line);
  }
  return lines;
}
