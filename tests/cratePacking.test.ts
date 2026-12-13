import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { crateFootprint, packCrates, tierScales } from "../src/ui/cratePacking";

const KiB = 1024;
const MiB = 1024 * 1024;

describe("crateFootprint", () => {
  it("grows the footprint with the order of magnitude", () => {
    expect(crateFootprint(KiB)).toEqual({ spanW: 1, spanH: 1 });
    expect(crateFootprint(9_999)).toEqual({ spanW: 1, spanH: 1 });
    expect(crateFootprint(10_000)).toEqual({ spanW: 2, spanH: 1 });
    expect(crateFootprint(999_999)).toEqual({ spanW: 2, spanH: 1 });
    expect(crateFootprint(1_000_000)).toEqual({ spanW: 2, spanH: 2 });
    expect(crateFootprint(16 * MiB)).toEqual({ spanW: 2, spanH: 2 });
  });

  it("clamps unknown sizes to the smallest crate", () => {
    expect(crateFootprint(0)).toEqual({ spanW: 1, spanH: 1 });
  });
});

describe("tierScales", () => {
  it("spreads each tier from 0.8 to 1.0 relative to the set", () => {
    const scales = tierScales([1024, 2048, 4096, 100_000, 1_000_000]);
    expect(scales[0]).toBeCloseTo(0.8);
    expect(scales[2]).toBeCloseTo(1.0);
    // A tier with one crate is always full size.
    expect(scales[3]).toBe(1);
    expect(scales[4]).toBe(1);
  });

  it("keeps a lone crate at full size", () => {
    expect(tierScales([2048])).toEqual([1]);
  });

  it("does not let one tier rescale another", () => {
    const withHeavy = tierScales([2048, 1_000_000]);
    expect(withHeavy[0]).toBe(1);
    expect(withHeavy[1]).toBe(1);
  });
});

describe("packCrates", () => {
  it("packs big boxes first and fills gaps with small ones", () => {
    const { placements, rows, fill } = packCrates(
      [
        { spanW: 1, spanH: 1 },
        { spanW: 1, spanH: 1 },
        { spanW: 2, spanH: 2 },
        { spanW: 1, spanH: 1 },
        { spanW: 2, spanH: 1 },
      ],
      4,
    );
    expect(rows).toBe(3);
    expect(placements[2]).toMatchObject({ row: 0, col: 0, spanW: 2, spanH: 2 });
    expect(placements[4]).toMatchObject({ row: 0, col: 2, spanW: 2, spanH: 1 });
    // Light crates fill the free cells below the big ones.
    expect(placements[0]).toMatchObject({ row: 1, col: 2 });
    expect(placements[1]).toMatchObject({ row: 1, col: 3 });
    expect(placements[3]).toMatchObject({ row: 2, col: 0 });
    expect(fill).toBeCloseTo(9 / 12);
  });

  it("never overlaps or overflows the shelf", () => {
    const footprints = [
      { spanW: 2, spanH: 2 },
      { spanW: 1, spanH: 1 },
      { spanW: 2, spanH: 1 },
      { spanW: 1, spanH: 1 },
      { spanW: 2, spanH: 2 },
    ];
    const columns = 3;
    const { placements } = packCrates(footprints, columns);
    const cells = new Set<string>();
    for (const { row, col, spanW, spanH } of placements) {
      expect(col + spanW).toBeLessThanOrEqual(columns);
      for (let r = row; r < row + spanH; r += 1) {
        for (let c = col; c < col + spanW; c += 1) {
          const key = `${r},${c}`;
          expect(cells.has(key)).toBe(false);
          cells.add(key);
        }
      }
    }
    expect(placements).toHaveLength(footprints.length);
  });

  it("is stable for the same input", () => {
    const input = [
      { spanW: 1, spanH: 1 },
      { spanW: 2, spanH: 2 },
    ];
    expect(packCrates(input, 4)).toEqual(packCrates(input, 4));
  });

  it("throws for a footprint wider than the shelf instead of hanging", () => {
    expect(() => packCrates([{ spanW: 2, spanH: 1 }], 1)).toThrow(/spanW 2 exceeds columns 1/);
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects columns %s", (columns) => {
    expect(() => packCrates([{ spanW: 1, spanH: 1 }], columns)).toThrow(RangeError);
  });

  it("names the offending dimension and value when a guard rejects", () => {
    expect(() => packCrates([], 0)).toThrow(/columns.*got 0/);
    expect(() => packCrates([{ spanW: 1.5, spanH: 1 }], 2)).toThrow(/footprint 0 spanW.*got 1\.5/);
    expect(() => packCrates([{ spanW: 1, spanH: 0 }], 2)).toThrow(/footprint 0 spanH.*got 0/);
  });

  it("breaks equal-area ties toward the wider crate", () => {
    const { placements } = packCrates(
      [
        { spanW: 1, spanH: 2 },
        { spanW: 2, spanH: 1 },
      ],
      2,
    );
    // The wider 2x1 takes row 0, so the 1x2 has to start on row 1.
    expect(placements[0]).toMatchObject({ row: 1, col: 0 });
  });

  it("treats only a crate's own cells as occupied when choosing a slot", () => {
    // Both shelves pack perfectly; a bounds check one cell too wide or tall
    // would skip a valid slot and waste a row.
    expect(
      packCrates(
        [
          { spanW: 1, spanH: 1 },
          { spanW: 1, spanH: 2 },
          { spanW: 1, spanH: 3 },
          { spanW: 2, spanH: 1 },
        ],
        2,
      ),
    ).toMatchObject({ rows: 4, fill: 1 });
    expect(
      packCrates(
        [
          { spanW: 1, spanH: 1 },
          { spanW: 1, spanH: 2 },
          { spanW: 1, spanH: 2 },
          { spanW: 1, spanH: 3 },
        ],
        2,
      ),
    ).toMatchObject({ rows: 4, fill: 1 });
  });
});

describe("packCrates properties", () => {
  // Only input the guard accepts: columns 2..4, integer spans >= 1, spanW <= columns.
  const packingArb = fc.integer({ min: 2, max: 4 }).chain((columns) =>
    fc.tuple(
      fc.constant(columns),
      fc.array(
        fc.record({
          spanW: fc.integer({ min: 1, max: columns }),
          spanH: fc.integer({ min: 1, max: 3 }),
        }),
        { maxLength: 8 },
      ),
    ),
  );

  // Termination is asserted by the runs themselves completing under the test
  // timeout: every accepted footprint fits on a fresh row, so the row scan ends.
  it("places every crate exactly once without overlap or overflow", () => {
    fc.assert(
      fc.property(packingArb, ([columns, footprints]) => {
        const { placements, rows, fill } = packCrates(footprints, columns);
        expect(placements.map(({ index }) => index).sort((a, b) => a - b)).toEqual(
          footprints.map((_, index) => index),
        );
        const cells = new Set<string>();
        for (const { row, col, spanW, spanH } of placements) {
          expect(col + spanW).toBeLessThanOrEqual(columns);
          expect(row + spanH).toBeLessThanOrEqual(rows);
          for (let r = row; r < row + spanH; r += 1) {
            for (let c = col; c < col + spanW; c += 1) {
              const key = `${r},${c}`;
              expect(cells.has(key)).toBe(false);
              cells.add(key);
            }
          }
        }
        expect(fill).toBeGreaterThanOrEqual(0);
        expect(fill).toBeLessThanOrEqual(1);
      }),
      { numRuns: 150 },
    );
  });
});
