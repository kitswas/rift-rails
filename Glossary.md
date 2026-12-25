# Rift Rails

Rift Rails is an infinite rogue-like about surviving a train voyage. Its domain covers the Voyage, the Realms it enters, and the optional Storylines that follow it.

## Language

### Voyage and realms

**Rift Rails**: An infinite rogue-like about surviving a train voyage.
_Avoid_: app, client.

**Voyage**: One trip, from the first departure to the end.
_Avoid_: run, session, playthrough.

**Train**: The vehicle you ride. If it is wrecked, the Voyage ends.
_Avoid_: locomotive, vehicle.

**Crucible Engine**: The Train's power source. It sets your maximum Energy.
_Avoid_: engine, core.

**Engine Tier**: How strong the Crucible Engine is. Higher tiers add Energy and Fuel cost per jump.
_Avoid_: engine level, tier.

**Weapon Tier**: How strong the Train's weapons are. Higher tiers help in fights.
_Avoid_: weapon level, attack.

**Rift Jump**: Travel to a new Realm. It costs Fuel.
_Avoid_: travel, warp, teleport.

**Realm**: A place you reach by a Rift Jump.
_Avoid_: dimension, level, area.

**Sector Node**: The kind of place you are in, and what you can find there.
_Avoid_: node type, location type.

**Waypoint**: How far you have traveled. Every tenth one is a Mission Hub.
_Avoid_: sector, jump count, Major Outpost.

**Difficulty Preset**: The balance tier chosen for a Voyage: Casual, Standard, or Survival.
_Avoid_: mode, level, setting.

**Mission Hub**: A safe depot for trade, repairs, and contracts.
_Avoid_: station, outpost, hub.

**Realm Request**: One non-Hub Realm's request, drawn on arrival and revealed by Survey. It names the problem and the action that resolves it.
_Avoid_: mission, quest, contract, hint.

**Brief**: What Survey reveals about a Realm Request: the problem, the clue, and the Chapter step.
_Avoid_: tooltip, hint, prompt.

**Chapter**: A Hub-to-Hub leg of linked Realm Requests, closed on Hub arrival.
_Avoid_: act, stage, arc.

**Chapter Summary**: The non-terminal panel that records a Chapter, its resolved and unresolved steps.
_Avoid_: recap, report, mission summary.

### Train and resources

**Hull**: The Train's outer shell. At zero, the Train is wrecked.
_Avoid_: health, HP, armor.

**Fuel**: What the Train spends to travel. It does not refill on its own.
_Avoid_: gas, energy.

**Energy**: Points you spend on actions. Each Rift Jump refills them.
_Avoid_: stamina, mana, AP.

**Flux**: The game's currency. Earn it from Encounters. Spend it on improvements, repairs, and Fuel.
_Avoid_: gold, credits.

**Reputation**: How much the Mission Hubs trust you. It unlocks better contracts.
_Avoid_: rep, favor, fame.

**Module**: A Train addition that helps you explore or survive. Carriages carry the module mounts.
_Avoid_: upgrade, perk.

**Carriage**: A Train car that adds module mounts or makes resources between jumps. The Conductor's Carriage is always installed and cannot be sold or burned.
_Avoid_: wagon, car.

**Burner**: What the train feeds when Fuel is short: Hull plating, an installed Module, or a Carriage.
_Avoid_: Desperate Measure, emergency refuel.

**Survey**: Spending Energy to see what you can do here.
_Avoid_: explore, scout.

**Encounter**: The actions you can take here after a Survey.
_Avoid_: event, fight.

### Storylines

**Storyline**: A short optional story with branches.
_Avoid_: quest, campaign.

**Scene**: One line of a Storyline: who does what to what.
_Avoid_: beat, node.

**Actor**: Who a Scene is about.
_Avoid_: speaker.

**Verb**: What an Actor does. On a branch, the thing you must do next.
_Avoid_: action id.

**Target**: What an Actor acts on.
_Avoid_: object, victim.

**Outcome**: What happens after a Scene.
_Avoid_: result, reward.

**Trigger**: The event that starts a Storyline or completes a branch.
_Avoid_: condition, listener.

**Choice**: The button you pick. On the first Scene, it picks what to wait for.
_Avoid_: answer, resolution.

**X-verb-Y chain**: The rule for linking Scenes: reuse one part with a new Actor.
_Avoid_: triplet chain, actor-verb-target rule.

**Story Progress**: Where a Storyline stands: active or complete, with a waiting state.
_Avoid_: quest state, progress flag.
