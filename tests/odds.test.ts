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
