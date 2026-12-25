# Measurement harness

Deterministic, player-facing snapshot of the UI: a JSON report of layout,
accessibility, motion, and comprehension proxies plus PNG screenshots. Used to
compare a change against a baseline so each fix is accepted on evidence, not
impression.

The harness does not gate: there are no pass/fail rules, no timing or latency
metrics, and fun stays a human judgment.

## Commands

```sh
pnpm measure --label <name>
pnpm measure:compare <before-label-or-path> <after-label-or-path>
```

`--label` is required and must match `[a-zA-Z0-9._-]+`; a bad or missing label
exits with `Usage: pnpm measure --label <name>`. Running the same label again
deletes `artifacts/measure/<name>/` first.

`measure:compare` accepts labels (`artifacts/measure/<label>/report.json`) or
explicit `.json` paths. It flattens both `scenarios` trees and prints every
changed metric (`before` / `after`), then lists screenshot pairs found in either
snapshot (`(missing)` when only one side has the file). `meta` is not compared.

## What a run does

1. Builds with Vite and serves `vite preview` on a free local port.
2. Launches Playwright Chromium and opens `/?debug`.
3. Uses a fixed `Math.random` seed and a fresh browser context per scenario.
4. Writes `artifacts/measure/<label>/report.json` and
   `artifacts/measure/<label>/shots/*.png` (`artifacts/` is gitignored).

Scenarios:

| Scenario | Viewport | Reduced motion |
| --- | --- | --- |
| `desktop` | 1280×800 | no |
| `mobile` | 390×844 | no |
| `reduced-motion` | 1280×800 | `reduce` |

Each scenario records `viewport`, `reducedMotion`, `states`, `flows`, and
`errors` (`console`, `page`, `request`; `net::ERR_ABORTED` is ignored).
`meta` records label, commit, dirty flag, browser version, and Node version.

## States

Screenshots are named `<desktop|mobile|reduced>-<state>.png` and use
`animations: "disabled"`.

- `desktop`: `title`, `departure-difficulty`, `departure-cargo`, `bridge-idle`,
  `cutscene`, `bridge-idle-after-inspect` (metrics only), `encounter`,
  `mission-board`, `settings`, `forge`, `manual`.
- `mobile`: `title`, `departure-difficulty`, `departure-cargo`, `bridge-idle`,
  `cutscene`, `encounter`, `settings`, `manual`.
- `reduced-motion`: `title`, `bridge-idle`, `cutscene`, `forge`, `settings`.

The cutscene state plays an in-memory story (`The Lantern`) through
`window.__rift.cutscene.playStory` and advances it afterwards.

## Metrics

Every captured state runs `collectSnapshot` and records:

- `title`, `viewport`, `activeElement`, `activeFocusRing` (`onElement`,
  `onLabel`).
- `interactiveCount`, `unnamedControls` - visible interactive controls with an
  empty accessible name.
- `smallTargets` - visible interactive controls smaller than 24px in either
  dimension; radio/checkbox targets are measured on their wrapping label.
- `clippedControls` - visible interactive controls clipped by a hiding ancestor
  or the viewport; controls inside a horizontally scrollable ancestor are
  exempt.
- `clippedLabels` - leaf text clipped by its own box; `.visually-hidden` and
  `text-overflow: ellipsis` are exempt.
- `runningAnimations` - visible elements with a nonzero animation duration.
- `smoothScroll` - elements whose computed `scroll-behavior` is `smooth`.
- `activeTab` / `activeTabAria` - the `.nav-tab.active` id and the
  `.nav-tab[aria-current="true"]` id.
- `primaryControls` - visible entries from `btn-ignite`, `btn-new-game`,
  `btn-tutorial`, `btn-depart`, `btn-explore`, `btn-travel`, `btn-burn-plating`,
  `btn-new-voyage`, plus visible buttons inside `#outfit-dialog` keyed by id
  (`outfit-cancel`) or `outfit-dialog-button-<index>` for unnamed choices, each
  with `disabled`, `width`, `height`, and `inViewport`.
- `actionTickets` - visible `#encounter-choices button.action-ticket` entries:
  `count`, `enabled`, and how many show cost, gain, odds, fail, requirement, or
  a missing name.
- `inspectCells` - visible `[data-inspect]` keys.
- `overflow` - horizontal document and body overflow (`docX`, `bodyX`).

## Flows

- `desktop.flows.inspect` - clicks every visible `[data-inspect]` and reports
  how many cells exist and which do not add an `[INTEL]` entry to
  `#story-log`.
- `reduced-motion.flows.paneSwitch` - counts `scroll` events on `#snap-slider`
  during a `#tab-forge` click and 700ms wait. One event means an instant jump;
  many events mean an animated scroll.

## Playtest

```sh
pnpm playtest [--runs N] [--seed S] [--difficulty normal|easy|hard] \
  [--burn-order plating|parts] [--concurrency N] [--max-jumps N] [--shop]
```

A player-facing engagement run: Playwright Chromium drives the real UI through
visible controls only (no state injection, no `window.__rift`), against a Vite
dev server the script spawns on a free port and kills when done. Defaults:
3 runs, `normal`, `plating`, seed `24301`, concurrency 3, jump cap 120, shop off.

Each run gets a fresh browser context with a seeded `Math.random`, clicks New
Game, picks the difficulty radio on the Departure Manifest, and departs. It
then loops like an engaged player: close Chapter Summary (`Continue Voyage`)
and cutscene overlays; Survey when enabled; read the Brief (clue, step,
resolved state) and click the matching `#encounter-choices` ticket when offered,
otherwise the first enabled non-menu ticket; on the Hub (no Brief) repair only
when Hull is below 100%, else refuel, else skip. Menu tickets (`Visit the depot`,
`Visit the mission board`) are never clicked unless `--shop` is passed. When no
energy remains it travels and waits for the sector to change; when travel is
unaffordable it feeds the Burner in `--burn-order` preference (`plating` =
plating, module, carriage; `parts` = module, carriage, plating).

With `--shop`, on the first Hub arrival with Flux at least the cheapest
Module/Carriage cost (10 Flux for the Astrolabe), the bot clicks `Visit the
depot`, browses `Browse Modules` then `Browse Carriages` if needed, buys the
cheapest affordable docket (e.g. Astrolabe), then backs out and leaves the
depot before continuing. Purchased item names are recorded per run and in the
summary alongside Burner `module`/`carriage` feeds. Without `--shop` the depot
stays untouched, preserving the default run.

A visible wreck shell ends the run; a run that reaches the jump or step cap, or
finds no enabled control, is a `timeout`.

Each run records ending (`wreck`, `stranded`, `timeout`), waypoint, jumps,
chapters closed, Briefs shown and acted on, matched-vs-other Brief action
clicks, distinct encounter verbs (ticket id with its `res_`/`hunt_`/`maze_`/
`hub_` prefix and plugin namespace stripped, e.g. `res_siphon` -> `siphon`),
clicks per action label, Burner feeds by kind, purchased depot items, final
Hull/Fuel/Flux, friction notes, console errors, and page errors. A run with any
console error is listed as an issue in the summary. A Brief that appears while
every ticket is disabled is listed with its clue, kicker and ticket states
instead of being clicked. Results go to
`artifacts/playtest/playtest-<difficulty>-<burnOrder>[-shop].json`; a summary
table is printed to stdout. Matching is the script's reading of the Brief clue;
it is not a pass/fail gate.
