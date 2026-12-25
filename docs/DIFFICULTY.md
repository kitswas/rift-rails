# Difficulty

Three presets, chosen on the Departure Manifest and stored per Voyage.

| Preset | Id | Identity |
| --- | --- | --- |
| Casual | `easy` | Scenic storyline |
| Standard | `normal` | Baseline roguelike balance |
| Survival | `hard` | High-pressure |

Standard carries no overrides: it is the game exactly as configured. Ids stay
`easy`/`normal`/`hard`; they are stable identifiers, not player-facing text -
only the labels changed. There is no Iron Rail preset.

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
| Standard d1 | 19 | 49.0% | 702 stranded, 298 wreck |
| Survival d2 | 20 | 50.0% | 576 stranded, 410 wreck, 14 stalled |

All matched cells are within one waypoint and 1.5 points of the target.

Preset values:

- Casual: `startFuel` 13, `huntWinRateDelta` 0.19, `hubCostDelta` -1,
  `sectorPoolCounts` 4/3/2.
- Standard: no overrides.
- Survival: `startFuel` 5, `huntWinRateDelta` -0.2, `hullDamageDelta` 2,
  `hubCostDelta` 2.

Base: `TRAVEL_BASE_FUEL_COST` 3. It was the smallest single config change
that put Standard on target (41/100% → 19/49.0%).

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
