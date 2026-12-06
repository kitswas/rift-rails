import { describe, expect, it } from "vitest";
import { crateSpans, packCrates } from "../src/ui/cratePacking";

describe("crateSpans", () => {
  it("keeps small manifests uniform", () => {
    expect(crateSpans([100, 400, 900])).toEqual([1, 1, 1]);
  });

  it("gives heavier-than-median cargo a double footprint", () => {
    // sorted: 10 20 30 40 50 -> median 30
    expect(crateSpans([10, 20, 30, 40, 50])).toEqual([1, 1, 1, 2, 2]);
  });
});

describe("packCrates", () => {
  it("packs heavy crates first and fills the gaps with light ones", () => {
    const { placements, rows, fill } = packCrates([1, 1, 2, 1, 2], 4);
    expect(rows).toBe(3);
    // Both 2x2 crates sit on the first shelf.
    expect(placements[2]).toMatchObject({ row: 0, col: 0, span: 2 });
    expect(placements[4]).toMatchObject({ row: 0, col: 2, span: 2 });
    // Light crates then fill the next shelf left to right.
    expect(placements.filter((p) => p.span === 1).map((p) => [p.row, p.col])).toEqual([
      [2, 0],
      [2, 1],
      [2, 2],
    ]);
    expect(fill).toBeCloseTo(11 / 12);
  });

  it("never overlaps or overflows the shelf", () => {
    const spans = [2, 1, 2, 1, 1, 2, 1];
    const columns = 3;
    const { placements } = packCrates(spans, columns);
    const cells = new Set<string>();
    for (const { row, col, span } of placements) {
      expect(col + span).toBeLessThanOrEqual(columns);
      for (let r = row; r < row + span; r += 1) {
        for (let c = col; c < col + span; c += 1) {
          const key = `${r},${c}`;
          expect(cells.has(key)).toBe(false);
          cells.add(key);
        }
      }
    }
    expect(placements).toHaveLength(spans.length);
  });

  it("is stable for the same input", () => {
    expect(packCrates([1, 2, 1, 2], 4)).toEqual(packCrates([1, 2, 1, 2], 4));
  });
});
