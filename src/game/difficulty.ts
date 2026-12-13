// Difficulty module: turns a preset id into the complete rules a Voyage applies.
// Presets, config and the sector baseline are injected; this module never reads GAME_DATA.

import { DIFFICULTY_IDS } from "./types";
import type { DifficultyId, DifficultyPreset, DimId, GameConfig } from "./types";

/** Fully resolved difficulty modifiers: every field is concrete. */
export interface DifficultyRules {
  readonly id: DifficultyId;
  readonly startFuel: number;
  readonly startHull: number;
  readonly huntWinRateDelta: number;
  readonly hullDamageDelta: number;
  readonly hubCostDelta: number;
  readonly desperateHullCostDelta: number;
  readonly sectorPoolCounts: Partial<Record<DimId, number>>;
}

export interface DifficultyModuleOptions {
  presets: Record<string, DifficultyPreset>;
  config: GameConfig;
  baselineSectorPoolCounts?: Partial<Record<DimId, number>>;
  fallbackId?: DifficultyId;
}

const DEFAULT_FALLBACK: DifficultyId = "normal";

/**
 * Resolves difficulty presets into complete rules. All inputs are read-only;
 * every call returns a fresh object, so modules over separate tables cannot
 * affect each other.
 */
export class DifficultyModule {
  private readonly presets: Record<string, DifficultyPreset>;
  private readonly config: GameConfig;
  private readonly baseline: Partial<Record<DimId, number>>;
  private readonly fallbackId: DifficultyId;

  constructor(opts: DifficultyModuleOptions) {
    this.presets = opts.presets;
    this.config = opts.config;
    this.baseline = opts.baselineSectorPoolCounts ?? {};
    this.fallbackId = opts.fallbackId ?? DEFAULT_FALLBACK;
  }

  /** Baseline difficulty ids that have a registered preset, in canonical order. */
  ids(): DifficultyId[] {
    return DIFFICULTY_IDS.filter((id) => Object.hasOwn(this.presets, id));
  }

  /** True when a preset is registered under this id. */
  has(id: string): boolean {
    return Object.hasOwn(this.presets, id);
  }

  /** Display label for an id; unknown ids read as the fallback preset. */
  label(id: string | undefined): string {
    return this.resolve(id)?.label ?? this.fallbackId;
  }

  /**
   * Complete rules for an id. Unknown or missing ids resolve to the fallback
   * preset (Standard by default), so callers never need a null check.
   */
  rules(id: string | undefined): DifficultyRules {
    const preset = this.resolve(id);
    const hullCeiling = this.config.MAX_HULL;
    return {
      id: preset?.id ?? this.fallbackId,
      startFuel: preset?.startFuel ?? this.config.START_FUEL,
      startHull: Math.min(hullCeiling, preset?.startHull ?? hullCeiling),
      huntWinRateDelta: preset?.huntWinRateDelta ?? 0,
      hullDamageDelta: preset?.hullDamageDelta ?? 0,
      hubCostDelta: preset?.hubCostDelta ?? 0,
      desperateHullCostDelta: preset?.desperateHullCostDelta ?? 0,
      sectorPoolCounts: { ...this.baseline, ...preset?.sectorPoolCounts },
    };
  }

  private resolve(id: string | undefined): DifficultyPreset | undefined {
    if (id !== undefined && Object.hasOwn(this.presets, id)) return this.presets[id];
    return Object.hasOwn(this.presets, this.fallbackId) ? this.presets[this.fallbackId] : undefined;
  }
}
