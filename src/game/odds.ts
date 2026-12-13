// Hit-chance curve shared by every probabilistic action. Logarithmic so each
// weapon tier adds less than the last, with a per-action ceiling: the cheap
// action can reach certainty, risky actions never do.
export function hitChance(
  base: number,
  ceiling: number,
  tier: number,
  delta: number,
  maxTier: number,
): number {
  const clampedTier = Math.min(Math.max(tier, 0), maxTier);
  const progress = maxTier > 0 ? Math.log1p(clampedTier) / Math.log1p(maxTier) : 1;
  const chance = base + (ceiling - base) * progress + delta;
  // Whole percentage points only: players should never hold a fraction in mind.
  const points = Math.round(Math.min(ceiling, Math.max(0, chance)) * 100);
  // Rounding can land one point above a ceiling that is not a whole percentage,
  // so step back once rather than hand back a chance above the ceiling.
  return (points / 100 > ceiling ? points - 1 : points) / 100;
}
