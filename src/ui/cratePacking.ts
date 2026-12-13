// Cargo bay packing: a crate's footprint follows the plugin's order of
// magnitude, and first-fit places the boxes so the shelf has no hole a
// smaller crate could fill.

export interface Footprint {
  spanW: number;
  spanH: number;
}

export interface PackedCrate extends Footprint {
  /** Index into the original crate list. */
  index: number;
  col: number;
  row: number;
}

export interface PackResult {
  placements: PackedCrate[];
  /** Grid rows used. */
  rows: number;
  /** Occupied cells / grid cells; 1 means a perfectly tight shelf. */
  fill: number;
}

// Tier edges are the exponent of the byte size (1 KiB, 10 KiB, 1 MiB).
const MIN_EXPONENT = 3;
const WIDE_EXPONENT = 4;
const HEAVY_EXPONENT = 6;

/** Footprint from order of magnitude: 1x1, wide 2x1, or 2x2. */
export function crateFootprint(bytes: number): Footprint {
  const exponent = bytes > 0 ? Math.floor(Math.log10(bytes)) : MIN_EXPONENT;
  if (exponent >= HEAVY_EXPONENT) return { spanW: 2, spanH: 2 };
  if (exponent >= WIDE_EXPONENT) return { spanW: 2, spanH: 1 };
  return { spanW: 1, spanH: 1 };
}

export function footprintKey(footprint: Footprint): string {
  return `${footprint.spanW}x${footprint.spanH}`;
}

/**
 * Per-tier scale, relative to the displayed set: the lightest crate in a tier
 * is 0.8, the heaviest 1.0 (1.0 for a lone crate).
 */
export function tierScales(sizes: number[]): number[] {
  const groups = new Map<string, number[]>();
  sizes.forEach((bytes, index) => {
    const key = footprintKey(crateFootprint(bytes));
    groups.set(key, [...(groups.get(key) ?? []), index]);
  });
  const scales = sizes.map(() => 1);
  for (const indexes of groups.values()) {
    const values = indexes.map((index) => sizes[index] ?? 0);
    const min = Math.min(...values);
    const max = Math.max(...values);
    indexes.forEach((index, slot) => {
      const bytes = values[slot] ?? 0;
      scales[index] = max > min ? 0.8 + (0.2 * (bytes - min)) / (max - min) : 1;
    });
  }
  return scales;
}

/** First-fit decreasing on a `columns`-wide shelf grid. */
export function packCrates(footprints: Footprint[], columns: number): PackResult {
  const assertDimension = (name: string, value: number): void => {
    if (!Number.isInteger(value) || value < 1) {
      throw new RangeError(`packCrates: ${name} must be a finite integer >= 1, got ${value}`);
    }
  };
  assertDimension("columns", columns);
  footprints.forEach((footprint, index) => {
    assertDimension(`footprint ${index} spanW`, footprint.spanW);
    assertDimension(`footprint ${index} spanH`, footprint.spanH);
    if (footprint.spanW > columns) {
      throw new RangeError(
        `packCrates: footprint ${index} spanW ${footprint.spanW} exceeds columns ${columns}`,
      );
    }
  });

  const occupied = new Set<string>();
  const key = (row: number, col: number): string => `${row},${col}`;
  const fits = (row: number, col: number, footprint: Footprint): boolean => {
    if (col + footprint.spanW > columns) return false;
    for (let r = row; r < row + footprint.spanH; r += 1) {
      for (let c = col; c < col + footprint.spanW; c += 1) {
        if (occupied.has(key(r, c))) return false;
      }
    }
    return true;
  };
  const area = (footprint: Footprint): number => footprint.spanW * footprint.spanH;

  // Most cells first; ties keep wide boxes left and the registry order stable.
  const order = footprints
    .map((footprint, index) => ({ footprint, index }))
    .sort(
      (a, b) =>
        area(b.footprint) - area(a.footprint) ||
        b.footprint.spanW - a.footprint.spanW ||
        a.index - b.index,
    );

  const placements: PackedCrate[] = [];
  let rows = 0;
  for (const { footprint, index } of order) {
    let placed = false;
    for (let row = 0; !placed; row += 1) {
      for (let col = 0; col + footprint.spanW <= columns; col += 1) {
        if (!fits(row, col, footprint)) continue;
        for (let r = row; r < row + footprint.spanH; r += 1) {
          for (let c = col; c < col + footprint.spanW; c += 1) occupied.add(key(r, c));
        }
        placements.push({ index, col, row, ...footprint });
        rows = Math.max(rows, row + footprint.spanH);
        placed = true;
        break;
      }
    }
  }

  const used = footprints.reduce((sum, footprint) => sum + area(footprint), 0);
  return {
    placements: placements.sort((a, b) => a.index - b.index),
    rows,
    fill: rows > 0 ? used / (rows * columns) : 0,
  };
}
