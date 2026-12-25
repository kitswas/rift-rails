# Human Playtest Kit

Template/protocol for real human playtest feedback. This is **not** results; record observations, do not fabricate them.

## How to run

```sh
pnpm install
pnpm dev
```

Open http://127.0.0.1:8000/. Use `?debug` only for local dev/debugging (it exposes debug hooks and changes the test surface).

Automated baseline (separate from human feedback): `pnpm playtest --runs 5 --difficulty normal` writes `artifacts/playtest/playtest-normal-plating.json`. See [Measurement harness](MEASUREMENT.md) for deterministic UI snapshots.

## Session protocol

- **Participant:** first-time player (no prior Rift Rails context). Record an anonymous id (`P01`, `P02`...).
- **Length:** 12-20 minutes.
- **Build/preset:** play **Standard** once. Optionally run one **Casual** or **Survival** session after, labeled separately.
- **Facilitation:** think-aloud is encouraged. Facilitator does **not** explain the UI, controls, or goals. Only intervene for blockers/bugs or to end the session.
- **Capture:** screen + audio if consented, otherwise written notes. Note timestamps (`mm:ss`) when the player hesitates, misclicks, looks confused, or asks a question.

## What to watch

Record evidence (quote/action/timestamp), not just impressions.

### First minute comprehension
- What does the player think the goal is?
- Do they find New Game / difficulty / Depart without prompting?
- Do they understand Hull, Fuel, Flux, and what a "run" is?

### Feedback
- Do they read log/feedback after an action and adjust?

### Burner panel
- Is Burner purpose clear (emergency fuel from owned assets)?
- Can they choose what to feed? Do they understand sacrifice/tradeoff?
- Do they use a non-plating feed when appropriate, or avoid Burner entirely?

### Journal
- Does Journal page read as history/progress? Can they navigate/open it?

### Pacing and desire
- When does repetition/boredom start (timestamp + trigger)?
- Friction/bugs: stuck states, unclear labels, misclicks, readability, performance.
- End prompt: "Would you start another run? Why / why not?"

## Collection table

| Participant | Preset | Time to first correct action (mm:ss) | Runs played | Journal pages | Distinct actions tried | Burner feeds used (kind/count) | Fun 1-5 | Wanted another run (Y/N) | Quotes / notes |
| --- | --- | --- | --- | ---: | ---: | --- | ---: | ---: | --- |
| P01 | Standard |  |  |  |  |  |  |  |  |

**Field notes:** "First correct action" = first deliberate action that advances intended play (not random click). "Distinct actions tried" = unique ticket/verb choices. "Burner feeds used" = e.g. `plating:1, module:0, carriage:0`.

## Pass / iterate signals

Use as discussion signals, not hard gates. No fabricated results.

**Pass signals (healthy):**
- Majority can name the tradeoff behind at least one Burner decision; a meaningful share choose a non-plating feed at least once when Burner is used.
- Players describe "one more run" desire or voluntarily start another run.
- Journal pages are described as progress/history, not confusion.

**Iterate signals (needs work):**
- Players cannot explain goal/controls after the first minute.
- Burner feels invisible, pointless, or unfairly destructive.
- Confusion points repeat across participants (list with timestamps and quotes).
- Boredom reported before a leg closes.

## Store and compare

- Save each session as `artifacts/playtest/human-YYYY-MM-DD-<participant>.md` (or `.json`) with the table row and timestamped notes. `artifacts/` is gitignored; share summaries in issues/PRs.
- Compare human notes against automated baselines in `artifacts/playtest/` (e.g. `playtest-normal-plating.json`, `playtest-normal-plating-shop.json`) for runs/journal pages/actions/ending distribution. Automated metrics are proxies; human comprehension/fun override them.
- When iterating, keep before/after human notes paired with the matching automated baseline label/date.
