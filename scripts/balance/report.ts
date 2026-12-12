// Aggregates for the balance CLI. Pure so tests can pin the math.

export interface RunOutcome {
  waypoint: number;
  cause: string;
  actions?: Record<string, number>;
}

/** Total applied actions per label across runs. Missing maps count as empty. */
export function actionCounts(runs: RunOutcome[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const run of runs) {
    for (const [label, count] of Object.entries(run.actions ?? {})) {
      counts[label] = (counts[label] ?? 0) + count;
    }
  }
  return counts;
}

export interface DriftTriple {
  fuel: number;
  hull: number;
  flux: number;
}

/** Resources whose observed drift diverges from analytic beyond tolerance. */
export function driftMismatch(
  observed: DriftTriple,
  expected: DriftTriple,
  tolerance: number,
): string[] {
  return (["fuel", "hull", "flux"] as const)
    .filter((key) => Math.abs(observed[key] - expected[key]) > tolerance)
    .map(
      (key) =>
        `${key} observed ${observed[key].toFixed(2)} vs analytic ${expected[key].toFixed(2)}`,
    );
}

/** Share of runs that reached each chapter boundary (10, 20, ... waypoints). */
export function survivalByChapter(runs: RunOutcome[], chapters = 5): number[] {
  if (runs.length === 0) return [];
  return Array.from({ length: chapters }, (_, index) => {
    const target = (index + 1) * 10;
    return runs.filter((run) => run.waypoint >= target).length / runs.length;
  });
}

export function causeCounts(runs: RunOutcome[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const run of runs) counts[run.cause] = (counts[run.cause] ?? 0) + 1;
  return counts;
}

/** Final waypoint -> number of runs, sorted by waypoint. */
export function waypointHistogram(runs: RunOutcome[]): [number, number][] {
  const counts = new Map<number, number>();
  for (const run of runs) counts.set(run.waypoint, (counts.get(run.waypoint) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => a - b);
}

const PRESET_FIELDS = ["startFuel", "startHull", "huntWinRateDelta"] as const;

/** Parse "--preset-sweep easy.huntWinRateDelta=-0.1,0.1" into preset, field, values. */
export function parsePresetSweep(spec: string): {
  preset: string;
  field: (typeof PRESET_FIELDS)[number];
  values: number[];
} {
  const { key, values } = parseSweep(spec);
  const [preset, field] = (key ?? "").split(".");
  const knownPresets = ["easy", "normal", "hard"];
  if (!preset || !knownPresets.includes(preset)) {
    throw new Error(`unknown difficulty preset: ${key}`);
  }
  if (!field || !(PRESET_FIELDS as readonly string[]).includes(field)) {
    throw new Error(`unknown preset field: ${key}`);
  }
  return { preset, field: field as (typeof PRESET_FIELDS)[number], values };
}

/** Parse "--sweep KEY=1,2,3" into a config key and candidate values. */
export function parseSweep(spec: string): { key: string; values: number[] } {
  const [key, list] = spec.split("=");
  if (!key || !list) throw new Error(`bad sweep spec: ${spec} (want KEY=v1,v2)`);
  const values = list.split(",").map(Number);
  if (values.some((value) => !Number.isFinite(value))) {
    throw new Error(`bad sweep value: ${spec}`);
  }
  return { key, values };
}
