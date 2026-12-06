// Cargo bay packing: heavier crates claim a 2x2 footprint, lighter ones 1x1,
// placed bottom-left first-fit so the shelf has no holes a smaller crate could fill.

export interface PackedCrate {
  /** Index into the original crate list. */
  index: number;
  col: number;
  row: number;
  span: number;
}

export interface PackResult {
  placements: PackedCrate[];
  /** Grid rows used. */
  rows: number;
  /** Occupied cells / grid cells; 1 means a perfectly tight shelf. */
  fill: number;
}

/** Below this many crates, size differences are noise; keep every crate 1x1. */
const MIN_CRATES_FOR_VARIETY = 4;

const HEAVY_SPAN = 2;
const LIGHT_SPAN = 1;

/** Heavier than the median cargo gets a double footprint. */
export function crateSpans(sizes: number[]): number[] {
  if (sizes.length < MIN_CRATES_FOR_VARIETY) return sizes.map(() => LIGHT_SPAN);
  const sorted = [...sizes].sort((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
  return sizes.map((size) => (size > median ? HEAVY_SPAN : LIGHT_SPAN));
}

/** First-fit decreasing on a `columns`-wide shelf grid. */
export function packCrates(spans: number[], columns: number): PackResult {
  const occupied = new Set<string>();
  const key = (row: number, col: number): string => `${row},${col}`;
  const fits = (row: number, col: number, span: number): boolean => {
    if (col + span > columns) return false;
    for (let r = row; r < row + span; r += 1) {
      for (let c = col; c < col + span; c += 1) {
        if (occupied.has(key(r, c))) return false;
      }
    }
    return true;
  };

  // Heaviest first; ties keep the registry order so the layout is stable.
  const order = spans
    .map((span, index) => ({ span, index }))
    .sort((a, b) => b.span - a.span || a.index - b.index);

  const placements: PackedCrate[] = [];
  let rows = 0;
  for (const { span, index } of order) {
    let placed = false;
    for (let row = 0; !placed; row += 1) {
      for (let col = 0; col + span <= columns; col += 1) {
        if (!fits(row, col, span)) continue;
        for (let r = row; r < row + span; r += 1) {
          for (let c = col; c < col + span; c += 1) occupied.add(key(r, c));
        }
        placements.push({ index, col, row, span });
        rows = Math.max(rows, row + span);
        placed = true;
        break;
      }
    }
  }

  const used = spans.reduce((sum, span) => sum + span * span, 0);
  return {
    placements: placements.sort((a, b) => a.index - b.index),
    rows,
    fill: rows > 0 ? used / (rows * columns) : 0,
  };
}
