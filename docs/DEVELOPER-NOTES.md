# Developer notes: the energy & sector economy

Canonical copy. This block was originally embedded as a comment in `index.html`;
archived originals live in `artifacts/`. It records the design intent behind the
Energy and Sector economy. Keep it in sync when that economy changes.

```text
========================================================
DEVELOPER NOTES: THE ENERGY & SECTOR ECONOMY
*** CANONICAL COPY — DO NOT REMOVE ***
========================================================

1. ENGINE TIER = MAX ENERGY & RIFT JUMP COST
   - A larger engine increases the max Energy capacity of the train,
     allowing for more explorations and actions per Realm.
   - However, a heavier engine increases the Fuel cost to initiate a Rift Jump.
   - Anti-Trap Transparency: Human players exhibit bounded rationality and
     calculate within a short forward horizon. Upgrade buttons must explicitly
     disclose the increased jump cost and warn if current fuel cannot support it.
   - Energy resets completely upon entering a new Realm.

2. INFINITE PLAYABILITY BALANCE & CADENCE
   - All numerical values and strings live in one content graph built by buildGameData().
   - Onboarding Runway: An initial fixed sequence safely introduces mining,
     harvesting, combat, and upgrading without opening RNG death spirals.
   - Sector Cadence: Hubs are fixed at recurring waypoints to provide reliable
     tension-relief harbors. Deep-void nodes between Hubs are drawn from a
     balanced bag shuffle. The bag guarantees each node's composition per
     shuffle; it does not pace the order nodes appear in.
   - Tier-Scaled Mission Hub Economy: refueling scales with Engine Tier so
     that heavier industrial trains can replenish proportional jump fuel.
   - Biofuel Coherence: Solitary voidbeasts yield Energy Crystals (fuel + flux)
     so combat-oriented conductors do not face sudden fuel dead-ends.
     Packs yield Flux only, and a failed pack attack deals no Hull damage.

3. ENGAGING GAMEPLAY & BOUNDED RATIONALITY
   - Designed for human decision horizons (immediate 1-3 step lookahead)
     rather than predictive machine optimizers.
   - Generous starting fuel cushions exploration while preserving tight,
     earned near-miss survival moments across the deeper sectors.

4. CODE QUALITY RULES
   - Preserve comments. Comments explain why, not what.
   - Single source of truth. DRY.
   - No magic literals. Constant names explain purpose.
   - Literals only belong in assignment statements.

5. PROGRAM CORRECTNESS
   - The game uses embedded Runtime Assertions to verify its own logic.
   - verifyGraphIntegrity(): Runs on boot. Ensures content.transitions
     has no deadlocks or orphaned states (crucial when AI hallucinates edits).
   - verifyPaletteIntegrity(): Ensure log colour types remain visually distinct.
   - assertInvariants(): Runs after every UI update. Verifies mathematically
     impossible states (e.g., negative energy) haven't occurred.
   - Voyage mutates its state directly. UI phase changes flow through
     EngineService.transitionTo() (`src/game/engine.ts`); the phase machine
     consumes it through an injected dependency.
========================================================
```

## Decisions

Provenance for the economy rules above. Status tags: **user-explicit** (settled
by the maintainer in session), **agent-accepted** (agent-proposed, accepted in
session), **agent-assumed** (never confirmed), **genesis-settled** (present in
the root commit or its first-week successors), **OPEN** (recorded question, no
ruling yet). Citations give the date (IST) each decision was recorded.

- **Endless voyage, no finale.** The game is infinite from the root commit
  `8d792e7`, whose `index.html` is titled "Rift Rails: The Infinite Express";
  DEVELOPER NOTES §2 in `cad9605` promises
  "a mathematically infinite run (with good play)". No commit in the full
  history proposes a finale, victory, or chapter ending. Status: genesis-settled.
- **Runway, bag, and hub cadence.** `ac95508` introduced the opening runway,
  the shuffled sector bag, and periodic Hub waypoints to "prevent early RNG
  softlocks and pacing droughts". Status: genesis-settled; the runway array
  itself is unchanged since.
- **Resource rescale ×⅕.** The maintainer asked for smaller numbers that are
  easier to hold in mind (2026-12-08) and approved changing
  "whatever is required right now. Including the api" (2026-12-08). Landed in
  `b9f3bc4`: every exchange ratio preserved, Energy/tiers/Waypoints/Reputation/
  probabilities unscaled, API v5 break. Status: user-explicit.
- **Hull is a percentage.** From the root commit (`8d792e7` renders `100%` and
  "-25% Hull"). Reaffirmed 2026-12-10. The rescale set
  `MAX_HULL` to 20 without updating the percent rendering; HUD, wreck screen,
  Burner, and Goblin Engineer logs all convert points to
  `hull / MAX_HULL × 100` since 2026-12-10. Status: user-explicit.
- **Integers only, user-facing.** No decimals in player-facing numbers
  (2026-12-07; `0ff5623`, `66d89e9`). Status: user-explicit.
  Encounter gain chips render rule amounts directly since 2026-12-10.
- **Pacing target.** One Hub-to-Hub leg should take 15–20 minutes, built on a
  guaranteed break-even option versus a risk-for-profit option
  (2026-12-07). Status: user-explicit. No timer metric exists in
  the balance harness yet; waypoint counts are the current proxy.
- **Economy items are genesis-era; prices were rescaled once.** Exoplating,
  Dimensional Map, Greenhouse, Orc Gunner, Goblin Engineer, and Desperate
  Measure all appear in the POC `8d792e7`; the Astrolabe module followed a
  day later in `2efa2d0`. No commit between 2026-08-16 and 2026-12-05 revises
  yard items, forge costs, or hub prices; `b9f3bc4` then rescaled every
  number ÷5 (forge base cost 75→15, hub repair 20→4). A 2026-12-06 audit found
  Deep Drill strictly dominated by Safe Harvest: 2 Energy + 3 Hull bought
  12 Flux, exactly two Safe Harvests with no Hull cost. On 2026-12-10 the
  maintainer ruled `RES_DRILL_FLUX` 15, after a balance-checker sweep
  (`12,15,18,24` gave identical competent/scripted outcomes; harness
  policies never drill at tier 0–1, and drill is unaffordable at tier 0
  because explore leaves 1 of 2 starting Energy). 15 is the minimal
  non-dominated value: hub repair prices 3 Hull at 2 Flux, so break-even
  is >14 at every depth.
  Status: genesis-settled for item origins (rescale user-explicit above);
  the Deep Drill reprice is user-explicit 2026-12-10. Depth-band scaling
  (`f20af62`, agent-added, unruled) was removed 2026-12-10; difficulty
  presets (starting resources, hunt win delta, whole-voyage levers) are the
  only difficulty mechanism.
- **Difficulty presets calibrated by lookahead depth.** On 2026-12-10 the
  maintainer ruled the same target for every matched cell — median 20
  waypoints, wp20 50%, 1000 runs at seed 1: casual lookahead d0 on Casual,
  d1 on Standard, d2 on Survival (expert d3 on Survival is a ceiling check
  only). On 2026-12-12 the maintainer adopted Model B whole-voyage levers,
  ruled that no preset starts wounded, and dropped Iron Rail. Every
  `startHull` override is gone. Final calibration (pre-Burner, 2026-12-12;
  superseded by Burner recalibration below), 1000 runs seed 1:
  Casual d0 19/49.1%, Standard d1 19/49.0%, Survival d2 20/50.0%.
  `TRAVEL_BASE_FUEL_COST` 2→3 was the smallest single config change that
  put Standard on target. Casual keeps hunt 0.19, Hub -1 and the 4/3/2
  sector mix; Survival takes starting Fuel 5, hunt -0.2, hazard Hull +2 and
  Hub +2. Status: user-explicit target 2026-12-10.
- **Burner overhaul.** 2026-12-25 replaced Desperate Measure with the Burner:
  Hull plating remains the direct Hull→Fuel feed, and an installed Module or
  Carriage can also be fed to the Burner for Fuel. Feeding runs only in
  IDLE/ENCOUNTER and never during the guided tutorial. Status: user-explicit.
- **Burner recalibration.** 2026-12-25, after the Burner merge: matched cells
  re-measured at 1000 runs seed 1 as Casual d0 19/49.1%, Standard d1
  19/43.7%, Survival d2 19/49.5%. Standard gained `huntWinRateDelta` 0.11
  (one preset field) → 19/49.7%; Survival gained `huntWinRateDelta` -0.19
  (one preset field) → 20/50.0%; Casual unchanged (19/49.1%). No global
  config numbers changed; exact 20/50 for all three is blocked by median
  quantization. Status: agent-accepted under maintainer recalibration
  instruction.
- **Maze-blast Standard verb calibration.** 2026-12-25: Standard d1 used only
  two encounter verbs, so `MAZE_BLAST_BASE_DMG` moved 6→3 to make
  `maze_blast` a third Standard verb, with measured one-field preset
  compensations: Casual `burnerHullCostDelta` 1, Standard `huntWinRateDelta`
  0.11→0.21, Survival `hubCostDelta` 2→4 and `huntWinRateDelta`
  -0.19→-0.25. Verified at 1000 runs seed 1: Casual d0 19/48.1%, Standard d1
  19/49.7% with 3 active encounter verbs (res_siphon 2.065, hunt_solitary
  1.96, maze_blast 0.132/run; wreck 177 / stranded 823), Survival d2 20/51.3%
  (wreck 437 / stranded 511 / stalled 52). Side effect: request-aware policy
  measured 27/84.0% at 500 runs, recorded as a measured tradeoff rather than
  a target change. Provenance: measured hunt-delta/preset calibration applied
  via `--set` and `--preset-set`; this supersedes the 2026-12-25 Burner
  recalibration numbers above, which remain as history. Status:
  agent-accepted under maintainer recalibration instruction.
