import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { hitChance } from "../src/game/odds";

describe("hitChance", () => {
  it("hits the base at tier 0 and the ceiling at max tier", () => {
    expect(hitChance(0.6, 1, 0, 0, 3)).toBeCloseTo(0.6);
    expect(hitChance(0.6, 1, 3, 0, 3)).toBe(1);
    expect(hitChance(0.5, 0.85, 3, 0, 3)).toBe(0.85);
    expect(hitChance(0.3, 0.75, 3, 0, 3)).toBe(0.75);
  });

  it("returns whole percentage points", () => {
    expect(hitChance(0.3, 0.75, 2, 0, 3) * 100).toBe(66);
    expect(hitChance(0.6, 1, 2, 0, 3) * 100).toBe(92);
  });

  it("adds less with each tier", () => {
    const gain = (tier: number): number =>
      hitChance(0.6, 1, tier, 0, 3) - hitChance(0.6, 1, tier - 1, 0, 3);
    expect(gain(1)).toBeGreaterThan(gain(2));
    expect(gain(2)).toBeGreaterThan(gain(3));
  });

  it("caps above max tier and keeps the delta under the ceiling", () => {
    expect(hitChance(0.5, 0.85, 9, 0, 3)).toBe(0.85);
    expect(hitChance(0.5, 0.85, 0, 0.1, 3)).toBeCloseTo(0.6);
    expect(hitChance(0.5, 0.85, 3, 0.1, 3)).toBe(0.85);
  });
});

describe("hitChance properties", () => {
  const unitArb = fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true });
  const deltaArb = fc.double({ min: 0, max: 0.5, noNaN: true, noDefaultInfinity: true });

  interface OddsCase {
    base: number;
    ceiling: number;
    tier: number;
    delta: number;
    maxTier: number;
  }

  // base/ceiling in [0, 1] with base <= ceiling, tier in [-2, maxTier + 2],
  // delta in [0, 0.5], maxTier an integer in [0, 10].
  const oddsCaseArb: fc.Arbitrary<OddsCase> = fc
    .tuple(
      unitArb,
      unitArb,
      fc.integer({ min: 0, max: 10 }),
      fc.integer({ min: -2, max: 12 }),
      deltaArb,
    )
    .map(([a, b, maxTier, rawTier, delta]) => ({
      base: Math.min(a, b),
      ceiling: Math.max(a, b),
      maxTier,
      tier: Math.min(Math.max(rawTier, -2), maxTier + 2),
      delta,
    }));

  it("always returns a 2-decimal chance inside [0, ceiling]", () => {
    fc.assert(
      fc.property(oddsCaseArb, ({ base, ceiling, tier, delta, maxTier }) => {
        const chance = hitChance(base, ceiling, tier, delta, maxTier);
        expect(chance).toBeGreaterThanOrEqual(0);
        expect(chance).toBeLessThanOrEqual(ceiling);
        expect(chance).toBe(Math.round(chance * 100) / 100);
      }),
      { numRuns: 150 },
    );
  });

  it("never decreases when tier, base or delta grows", () => {
    fc.assert(
      fc.property(oddsCaseArb, fc.tuple(unitArb, unitArb), (input, [baseBump, deltaBump]) => {
        const { base, ceiling, tier, delta, maxTier } = input;
        const chance = hitChance(base, ceiling, tier, delta, maxTier);
        const raisedBase = base + (ceiling - base) * baseBump;
        const raisedDelta = Math.min(0.5, delta + deltaBump * 0.5);
        expect(hitChance(raisedBase, ceiling, tier, delta, maxTier)).toBeGreaterThanOrEqual(chance);
        expect(hitChance(base, ceiling, tier + 1, delta, maxTier)).toBeGreaterThanOrEqual(chance);
        expect(hitChance(base, ceiling, tier, raisedDelta, maxTier)).toBeGreaterThanOrEqual(chance);
      }),
      { numRuns: 150 },
    );
  });

  it("treats tier 0 and below alike", () => {
    fc.assert(
      fc.property(oddsCaseArb, fc.integer({ min: -2, max: 0 }), (input, tier) => {
        const { base, ceiling, delta, maxTier } = input;
        expect(hitChance(base, ceiling, tier, delta, maxTier)).toBe(
          hitChance(base, ceiling, 0, delta, maxTier),
        );
      }),
      { numRuns: 150 },
    );
  });

  it("treats max tier and above alike", () => {
    fc.assert(
      fc.property(oddsCaseArb, fc.integer({ min: 0, max: 5 }), (input, extra) => {
        const { base, ceiling, delta, maxTier } = input;
        expect(hitChance(base, ceiling, maxTier + extra, delta, maxTier)).toBe(
          hitChance(base, ceiling, maxTier, delta, maxTier),
        );
      }),
      { numRuns: 150 },
    );
  });
});
