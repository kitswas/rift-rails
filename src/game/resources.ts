/** Numeric resources a voyage action rule or plugin grant may adjust. */
export const ADJUSTABLE_RESOURCES: ReadonlySet<string> = new Set([
  "hull",
  "fuel",
  "energy",
  "flux",
  "rep",
]);

/** Upper bound for a numeric resource persisted in a save (fuel, flux, rep, jumpCount). */
export const MAX_PERSISTED_RESOURCE = Number.MAX_SAFE_INTEGER;
