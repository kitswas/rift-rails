# Difficulty

Three presets, chosen on the Departure Manifest and stored per Voyage.

| Preset | Id | Identity |
| --- | --- | --- |
| Casual | `easy` | Extra Fuel, cheaper Hub |
| Standard | `normal` | Balanced rules |
| Survival | `hard` | Scarce Fuel, harsher fights |

Standard is the configured baseline with one calibrated override,
`huntWinRateDelta` 0.21 (see Current state). Ids stay `easy`/`normal`/`hard`;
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
hold pressure past the opening, which is why the whole-voyage levers exist.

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

Final, 1000 runs, seed 1, with `TRAVEL_BASE_FUEL_COST` 3 and
`MAZE_BLAST_BASE_DMG` 3:

| Cell | Median | wp20 | Cause split |
| --- | --- | --- | --- |
| Casual d0 | 19 | 48.1% | 716 stranded, 284 wreck |
| Standard d1 | 19 | 49.7% | 823 stranded, 177 wreck; 3 active encounter verbs (res_siphon 2.065, hunt_solitary 1.96, maze_blast 0.132/run) |
| Survival d2 | 20 | 51.3% | 511 stranded, 437 wreck, 52 stalled |

All matched cells are within one waypoint and 1.9 points of the target.

Preset values:

- Casual: `startFuel` 13, `huntWinRateDelta` 0.19, `hubCostDelta` -1,
  `burnerHullCostDelta` 1, `sectorPoolCounts` 4/3/2.
- Standard: `huntWinRateDelta` 0.21.
- Survival: `startFuel` 5, `huntWinRateDelta` -0.25, `hullDamageDelta` 2,
  `hubCostDelta` 4.

Base: `TRAVEL_BASE_FUEL_COST` 3, `MAZE_BLAST_BASE_DMG` 3. After the
2026-12-25 Burner overhaul replaced Desperate Measure, Standard measured
19 / 43.7% with only two encounter verbs; `MAZE_BLAST_BASE_DMG` 6→3 enables
`maze_blast` as a third Standard verb at 0.132/run, and one-field preset
offsets keep all three cells near target: Standard's `huntWinRateDelta` 0.21
lands 19 / 49.7%, Survival adds `huntWinRateDelta` -0.25, `hubCostDelta` 4 and
`hullDamageDelta` 2 for 20 / 51.3%, and Casual adds `burnerHullCostDelta` 1
for 19 / 48.1% with its existing `startFuel` 13, `huntWinRateDelta` 0.19,
`hubCostDelta` -1 and 4/3/2 mix. All verified at 1000 runs, seed 1. Median is
quantized at this boundary: crossing 50% jumps 19 → 21, so exact 20/50 for
all three cells is not reachable without overshooting the others.

Lever notes:

- Burner plating cost is a strong Survival lever: Survival keeps
  `burnerHullCostDelta` 0 and taxes start Fuel, hunts, Hull damage and Hubs
  instead; Casual carries +1 Hull on Burner plating as its preset offset.
- Hub cost, hull damage and start Fuel are not monotonic under the player
  model. Measure whole presets, not one-field guesses.

## Open

- Add a local playtime record later: active milliseconds per Voyage, stored
  with the cross-Voyage records, so the 30-minute assumption can be checked
  against real play.
