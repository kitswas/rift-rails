# Storyline Plugins

Storyline plugins add optional dialogue scenes through the host API. They are
narrative-only: they register a definition, wait for real game actions, and log
consequences. They never call `api.grant` (grants are rejected while the game is
in `DIALOGUE`/`JUMPING`), never edit core engine files, and never bump the save
version.

Two bundled examples ship today: `rail-keeper` and `glass-courier`. Each owns
its own original cast.

## Definition schema

`api.registerStoryline(def)` accepts a JSON-only object shaped as follows
(`validateStoryline` in `src/game/storyline.ts` is the authority):

| Field         | Rule                                                                    |
| ------------- | ----------------------------------------------------------------------- |
| `id`          | `/^[a-z0-9][a-z0-9_-]{0,31}$/i`; unique per plugin                      |
| `title`       | non-empty, at most 120 chars                                            |
| `description` | non-empty, at most 500 chars                                            |
| `start`       | trigger that begins the story; `afterAction`, `afterJump`, `afterMission`, `afterMissionComplete`, or `onEnter` |
| `first`       | id of the entry node; this node must not have a `trigger`               |
| `nodes`       | 1–16 nodes; whole definition serialized under 64 KiB                    |

Each node has `id`, `actor` (≤80), `verb` (≤80), `target` (≤120), `outcome`
(≤240), `text` (≤2000), optional `trigger`, and 1–2 `choices`. Choice ids must
be unique; `next` is a node id or `null`. All node ids referenced by `next`
must exist, every node must be reachable from `first`, and there must be no
cycles. `onEnter` triggers are limited to `START`, `IDLE`, and `ENCOUNTER`.

Triggers:

```ts
{ event: "afterAction", actionId: "res_harvest", success: true }
{ event: "afterJump", jumpCount: 2 }
{ event: "afterMission", missionId: "supply_delivery" }
{ event: "afterMissionComplete", missionId: "my-plugin:my-route" }
{ event: "onEnter", phase: "ENCOUNTER" }
```

`actionId` must be a real key of the content graph's `actions` and `missionId`
a real key of its `missions` (`buildGameData` in `src/game/data.ts`) or a
registered mission id; the
host emits `afterAction` with `{ actionId, success }`, `afterMission` with
`{ missionId, label }` on acceptance, and `afterMissionComplete` with
`{ missionId, label, rewardFlux, rewardRep }` when the mission pays
(`src/main.ts`).

## X-verb-Y chain rule

Write each scene as a subject–verb–object triplet: `A verb B`. A follow-up
scene keeps the chain by reusing one participant with a new actor: `C verb A`
or `C verb B`. The branch's `verb` is the player's next verb in the game, so
its `actionId` must name the action with that verb.

Example (`rail-keeper`):

- `The splintered tie pinches the vapor vent` — `A verb B`.
- `Keeper Halden drills the splintered tie` — `C verb A`, waits for `res_drill`.
- `Keeper Halden siphons the vapor vent` — `C verb B`, waits for `res_siphon`.

## Branch-by-next-verb pattern

1. Pick one real action for `start`, plus one per branch if the branch should
   wait for a real action. If a narrative-only branch should resolve at once,
   leave its node without a trigger.
2. Give `first` exactly two choices pointing at the two branch nodes. A choice
   with an untriggered node presents that node immediately; a choice whose node
   has a trigger selects **which event to wait for**.
3. A waiting branch node carries `trigger: { event: "afterAction", actionId:
   <real action id>, success: true }` (or an `afterMission` trigger) and exactly
   one terminal choice (`next: null`).
4. `StorylineService` marks progress `waiting` when a triggered branch is
   chosen. Unrelated or failed actions do nothing; the first matching event
   presents the branch node, whose terminal choice completes the story and
   records the outcome trace.
5. Pending `afterAction` and `afterMission` branches are stop-scoped: an
   unmatched branch is marked `abandoned` when the next `afterJump` resolves.
   `afterJump`, `afterMissionComplete`, and `onEnter` waits stay active across
   jumps.
6. Never derive branch log lines from generic `api.on("afterAction", ...)` or
   `api.on("afterMission", ...)` listeners: those fire whether or not the branch
   was chosen. Present outcomes in the story scenes instead.

## Missions

`api.registerMission(def)` adds a route to the Mission Hub board. The board lists
it once the player's Reputation meets `repReq` and every `requiresCarriages`
carriage is installed. Accepting it starts a fixed route
of nodes for the next jumps; instant contracts (empty `steps`) are core data only
and cannot be registered by plugins.

| Field                     | Rule                                                                     |
| ------------------------- | ------------------------------------------------------------------------ |
| `id`                      | `/^[a-z0-9][a-z0-9_-]{0,31}$/i`; the host prefixes it with the plugin id |
| `label`                   | non-empty, at most 80 chars                                              |
| `desc`                    | optional, at most 2048 chars                                             |
| `repReq`                  | optional non-negative Reputation gate                                    |
| `costFuel`                | optional non-negative Fuel paid on acceptance                            |
| `steps`                   | 1–100 node ids, each 1–128 chars                                            |
| `once`                    | optional boolean; pay once per voyage, then leave the board                 |
| `requiresCarriages`       | optional array (max 16) of unique carriage names required to accept and kept protected while the mission is active |
| `rewardFlux`, `rewardRep` | optional non-negative integers, paid when the route completes               |

Steps are used verbatim. Write base nodes as `hunt`, `res`, `maze` or `hub`, and your
own nodes fully qualified as `my-plugin:my-node`. The route never replaces the
opening runway or a waypoint Hub, and a step only advances when that node is actually
visited. The mission resolves at the next Mission Hub: all steps seen pays the
reward, an unfinished route is dropped and logged as abandoned (no pay).
`afterMissionComplete` fires only on payout. Unloading the plugin removes its
missions and any active route that steps through its nodes.

## Decisions

Citations give the date (IST) each decision was recorded in session.

- **Mentor panel replaces tutorial cutscenes; generic engine remains.** The
  maintainer chose the step-by-step mentor panel over waypoint cutscenes for
  the tutorial and asked for Corvus' old cutscene dialogue back inside the
  mentor lines (2026-12-09). `2f59155`
  removed waypoint cutscenes, contextual cues, and skip machinery while
  keeping the generic plugin cutscene engine (registration only; playback
  owed, see below). Status: user-explicit.
- **Corvus ignoring the player is deliberate.** Corvus' unresponsive choices
  are flavour, not a branching defect (2026-11-07).
  Status: user-explicit.
- **Cutscene playback for plugins is owed, design open.** Plugin-facing
  `registerCutscene(def)` arrived in `d208f05` (host API v3). An internal
  `playCutscene` core implementation existed in `main.ts` at `85416f6` and was
  removed the same day in `194396a` during the EngineService rewire, leaving
  plugin registration with no playback caller. The
  maintainer ruled on 2026-12-10 that the cutscene system should be available
  to plugins (2026-12-10). No playback API shape was ever recorded;
  designing it (informed by the removed internal implementation) is owed in a
  later code phase.
  Status: OPEN design, settled intent.
- **Storyline DSL genesis.** `1d15016` (2026-11-09) introduced
  `StoryNode{actor, verb, target, outcome, text, trigger?, choices 1–2}` with the
  X-verb-Y step string as prototype, capped at 16 nodes / 64 KiB. The formal
  chain rule landed in `a806ec7`. Status: agent-accepted (2026-11-09, user
  asked for a proper storyline system).
- **Tutorial separated from the normal game.** A standalone title-screen
  Tutorial button runs a fully-guided, locked tutorial voyage; ordinary
  voyages never load the Corvus plugin or mentor, the departure checkbox is
  gone, and legacy enabled membership is stripped on resume. The voyage is
  completed in one sitting: an unfinished archive offers Continue as normal,
  Restart tutorial, or Cancel (2026-12-11). Status: user-explicit.
- **Route missions.** Routes pay only when every step is walked, bypass the
  sector bag and Astrolabe branching, and never replace the runway or a
  waypoint Hub (`ebe7c1c`, `21613af`). Route length is contested: the current
  4-step base routes (the Corvus plugin route is 3 steps) versus a 9-step
  hub-to-hub route the maintainer questioned on 2026-12-08. Status: OPEN.

## Adding a plugin

1. Create `packages/<id>/manifest.json`:
   `{ "id": "<id>", "name": "...", "version": "1.0.0", "minApi": 6,
   "entry": "main.js", "permissions": [], "description": "...",
   "defaultEnabled": false }`. `pnpm plugins:build` copies these fields into
   the registry and computes the zip's SHA-256.
2. Create `packages/<id>/main.ts`: import the `PluginLifecycle` type, declare a
   top-level `const plugin`, call `api.registerStoryline(...)` exactly once in
   `mount`, and export the plugin as default. Do not attach action/mission
   listeners for branch outcomes; those fire for unrelated choices. The host
   concatenates the bootstrap, built output, and kickoff, so the top-level
   `plugin` binding is required. The bootstrap source is generated from
   `src/game/worker/bootstrap.ts` by `pnpm worker:build`; CI checks it with
   `pnpm check:worker`.
3. Add `<id>` to `PLUGINS` in `scripts/build-plugins.mjs` and run
   `pnpm plugins:build`. The build is deterministic (fixed entry order, fixed
   timestamps) and regenerates `public/plugins/registry.json`. Commit the new
   zip and registry. The registry is the only plugin source; there is no
   manual install list in `src/ui/panels.ts`.
4. Add `tests/<id>.test.ts`: import the real lifecycle and manifest, assert the
   captured definition passes `validateStoryline`, check every trigger action
   or mission is real, drive `StorylineService` to prove immediate branches
   present and triggered branches resolve, and assert no side-effect listeners
   were registered. Avoid brittle snapshots.
5. Run `pnpm plugins:build`, then `pnpm format:check`, `pnpm typecheck`,
   `pnpm lint`, `pnpm check:docs` and `pnpm test`.

## How opt-in works

`defaultEnabled: false` means the registry entry is **not** loaded on a first
run. Enable it in **Settings → Plugins**; the download, hash check and toggle
behavior are described in [Plugin registry](PLUGIN-REGISTRY.md). The Corvus
tutorial is a special case: the plugin registers only his escort mission,
while the core mentor panel (`src/game/tutorial.ts`) guides the standalone
tutorial voyage. Only the title-screen Tutorial button loads it; ordinary
voyages never do.
