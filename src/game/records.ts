// Cross-voyage records live outside the voyage save: a wreck clears the run,
// never the best waypoint. Values are integers, like every player-facing number.
import type { StorageLike } from "./save";

export interface VoyageRecords {
  bestWaypoint: number;
  voyages: number;
}

export const RECORDS_KEY = "rift.records";

function wholeNumber(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.floor(num)) : fallback;
}

export function readRecords(storage: StorageLike): VoyageRecords {
  try {
    const raw = storage.getItem(RECORDS_KEY);
    if (!raw) return { bestWaypoint: 0, voyages: 0 };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { bestWaypoint: 0, voyages: 0 };
    const record = parsed as Record<string, unknown>;
    return {
      bestWaypoint: wholeNumber(record["bestWaypoint"], 0),
      voyages: wholeNumber(record["voyages"], 0),
    };
  } catch {
    return { bestWaypoint: 0, voyages: 0 };
  }
}

/** Record a finished voyage; returns the updated best and count. */
export function recordVoyage(storage: StorageLike, waypoint: number): VoyageRecords {
  const previous = readRecords(storage);
  const next: VoyageRecords = {
    bestWaypoint: Math.max(previous.bestWaypoint, wholeNumber(waypoint, 0)),
    voyages: previous.voyages + 1,
  };
  try {
    storage.setItem(RECORDS_KEY, JSON.stringify(next));
  } catch {
    // Unavailable storage keeps the run playable; the record just does not persist.
  }
  return next;
}
