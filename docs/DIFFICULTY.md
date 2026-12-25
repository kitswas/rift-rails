# Difficulty

Three presets, chosen on the Departure Manifest and stored per Voyage.

| Preset | Id | Identity |
| --- | --- | --- |
| Casual | `easy` | Scenic storyline |
| Standard | `normal` | Baseline roguelike balance |
| Survival | `hard` | High-pressure |

Standard is the configured baseline with one calibrated override,
`huntWinRateDelta` 0.11 (see Current state). Ids stay `easy`/`normal`/`hard`;
they are stable identifiers, not player-facing text - only the labels changed.
There is no Iron Rail preset.

## Model B levers

Presets may override any of these fields on `DifficultyPreset`:

- `startFuel` - starting Fuel.
- `huntWinRateDelta` - added to every hunt win chance.
- `hullDamageDelta` - added to hazard and failed-hunt Hull damage.
- `hubCostDelta` - added to Mission Hub repair and fuel costs.
- `burnerHullCostDelta` - added to the Burner's Hull plating cost.
- `sectorPoolCounts` - sector bag mix for the Voyage.

No preset starts wounded: `startHull` is never set. Opening-only levers do not
hold pressure past the first chapters, which is why the whole-voyage levers
exist.

## Target

Maintainer-ruled 2026-12-10: each matched cell should reach **median 20
waypoints, wp20 50%, over 1000 runs at seed 1**. Matched cells are casual
lookahead d0 on Casual, d1 on Standard, and d2 on Survival. Expert d3 on
Survival is a ceiling check only.

The target is also the session-length guide. One Hub-to-Hub leg is designed to
take 15-20 minutes, so 20 waypoints is roughly 30-40 minutes. Save and resume
cover the rest of a shorter sitting. No timer metric exists in the harness;
waypoint count is the proxy.

## Measuring

```sh
pnpm balance --runs 1000 --seed 1 --policy normal --difficulty normal --report bands
pnpm balance --runs 1000 --seed 1 --policy hard --difficulty hard --report bands
pnpm balance --runs 500 --seed 1 --policy normal --difficulty normal --preset-sweep normal.burnerHullCostDelta=0,1,2
pnpm balance --runs 500 --seed 1 --policy normal --set BURNER_PLATING_HULL_COST=4 --report bands
pnpm balance --runs 200 --seed 1 --policy normal --report dominance
```

`--policy` names the player model: `easy` (d0), `normal` (d1), `hard` (d2),
`expert` (d3), plus `scripted`, `competent`, and `random`. `--preset-sweep`
takes `preset.field=v1,v2` for numeric preset fields. `sectorPoolCounts` is not
numeric and is measured by running the whole preset.

## Current state

Final, 1000 runs, seed 1, with `TRAVEL_BASE_FUEL_COST` 3:

| Cell | Median | wp20 | Cause split |
| --- | --- | --- | --- |
| Casual d0 | 19 | 49.1% | 652 stranded, 348 wreck |
| Standard d1 | 19 | 49.7% | 776 stranded, 224 wreck |
| Survival d2 | 20 | 50.0% | 571 stranded, 408 wreck, 21 stalled |

All matched cells are within one waypoint and 1.5 points of the target.

Preset values:

- Casual: `startFuel` 13, `huntWinRateDelta` 0.19, `hubCostDelta` -1,
  `sectorPoolCounts` 4/3/2.
- Standard: `huntWinRateDelta` 0.11.
- Survival: `startFuel` 5, `huntWinRateDelta` -0.19, `hullDamageDelta` 2,
  `hubCostDelta` 2.

Base: `TRAVEL_BASE_FUEL_COST` 3. After the 2026-12-25 Burner overhaul
replaced Desperate Measure, Standard measured 19 / 43.7% because the Burner
kept the old plating numbers; one preset field, `huntWinRateDelta` 0.11
(plain +0.11 lands 60% → 71%; 0.12 overshoots median 21), moved Standard to
19 / 49.7% without touching Casual or Survival. Survival's `huntWinRateDelta`
moved -0.2 → -0.19 (one field, Survival only) → 20 / 50.0%; no global
config lever was needed. Tested config candidates (`START_FUEL` 11,
`RES_SIPHON_FUEL` 6, `HUB_REST_FLUX_COST` 2) overshot wp20 or shifted other
presets. Median is quantized at this boundary: Standard's histogram has
wp19 228, wp20 0, wp21 36, so crossing 50% jumps median 19 → 21; exact
20/50 for all three cells is not reachable without overshooting the others.

Lever notes:

- Burner plating cost dominates Survival: `burnerHullCostDelta` 1 vs 0 was
  17/28.6% vs 26/73.2% at 500 runs. Survival keeps it at 0 and taxes start Fuel,
  hunts and Hubs instead.
- Hub cost, hull damage and start Fuel are not monotonic under the player
  model. Measure whole presets, not one-field guesses.

## Open

- Add a local playtime record later: active milliseconds per Voyage, stored
  with the cross-Voyage records, so the 30-minute assumption can be checked
  against real play.
