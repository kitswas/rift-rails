# Rift Rails

Rift Rails is an infinite rogue-like adventure and survival game. Its domain covers a Voyage, the Realms that Voyage enters, and the optional narratives that observe it.

## Language

### Voyage and realms

**Rift Rails**: An infinite rogue-like adventure and survival game aboard a Train.
_Avoid_: app, client.

**Voyage**: One run, from the first departure to the end of the journey.
_Avoid_: run, session, playthrough.

**Train**: The player's vehicle. Its destruction ends the Voyage.
_Avoid_: locomotive, vehicle.

**Crucible Engine**: The core that powers the Train and grows with Engine Tier.
_Avoid_: engine, core.

**Engine Tier**: The Crucible Engine's level. It raises maximum Energy and the Fuel cost of each jump.
_Avoid_: engine level, tier.

**Weapon Tier**: The Train's armament level. Crew can raise its effective value in combat.
_Avoid_: weapon level, attack.

**Rift Jump**: Travel from one Realm to another, paid for with Fuel.
_Avoid_: travel, warp, teleport.

**Ley-Rails**: The infinite rails that fork during Rift Jumps.
_Avoid_: track, railway.

**Dimensional Trajectory**: A candidate route offered when Ley-Rails fork.
_Avoid_: route choice, nav choice.

**Realm**: A destination reached by a Rift Jump.
_Avoid_: dimension, level, area.

**Sector Node**: A Realm's type, deciding which resources, threats, or facilities are present.
_Avoid_: node type, location type.

**Resource Node**: A Realm with volatile vapors and concentrated flux seams.
_Avoid_: resource realm, mining site.

**Hunting Grounds**: A Realm where Voidbeasts nest near the rails.
_Avoid_: hunt, battlefield.

**Voidbeast**: A beast of the Hunting Grounds whose radiant crystal yields Fuel and Flux.
_Avoid_: monster, enemy.

**Apex Titan**: A titan of the Hunting Grounds that demands a raised Weapon Tier.
_Avoid_: boss, titan.

**Derelict Anomaly**: A high-risk Realm of ancient carriages and spatial tears with rich salvage.
_Avoid_: maze, dungeon.

**Waypoint**: A numbered milestone advanced by each Rift Jump. Every tenth Waypoint is a Mission Hub.
_Avoid_: sector, jump count, Major Outpost.

**Mission Hub**: A fortified neutral depot offering trade, repair, recruitment, and contracts.
_Avoid_: station, outpost, hub.

**Docking Bay**: The part of a Mission Hub opened to reveal its services.
_Avoid_: dock, bay.

**Train Yard**: The Mission Hub facility where the Yard Master outfits the Train.
_Avoid_: shop, store.

### Train and resources

**Module**: An installation that grants a specialized exploration or survival perk.
_Avoid_: upgrade, perk.

**Carriage**: A Train car that passively generates resources between jumps.
_Avoid_: wagon, car.

**Crew**: Specialist personnel who passively repair the Train or aid combat.
_Avoid_: party, companion.

**Workshop**: The place where Flux mutates the Crucible Engine and the Weapon Tier.
_Avoid_: forge, upgrade menu.

**Crucible Mutations**: Workshop expenditures of Flux that raise Engine Tier or Weapon Tier.
_Avoid_: forging, upgrades.

**Hull**: The Train's structural armor. At zero, the Train is destroyed.
_Avoid_: health, HP, armor.

**Fuel**: The reserve spent on Rift Jumps. It never refills on its own.
_Avoid_: gas, energy.

**Energy**: Local action points spent on Survey and other actions. Each Rift Jump restores it.
_Avoid_: stamina, mana, AP.

**Flux**: Catalytic currency earned from Realms, hunts, and deliveries, spent on mutations and yard gear.
_Avoid_: gold, credits, currency.

**Reputation**: Standing at Mission Hubs, earned by deliveries to unlock VIP contracts.
_Avoid_: rep, favor, fame.

**Desperate Measure**: A sacrifice of Hull to feed the Crucible for Fuel.
_Avoid_: strip plating, emergency refuel.

**Critical Breach**: Destruction of the Train when Hull reaches zero.
_Avoid_: death, game over.

**Stranded in Void**: A Voyage that can neither jump, act locally, nor sacrifice Hull for Fuel.
_Avoid_: soft lock.

**Survey**: An expenditure of Energy that reveals a Realm's actions.
_Avoid_: explore, scout.

**Encounter**: The local actions revealed by a Survey.
_Avoid_: event, fight.

### Storytelling and plugins

**Cutscene**: A fixed sequence of beats with two choices per beat.
_Avoid_: dialogue, cinematic.

**Plugin**: An optional game extension delivered through the Plugin Registry.
_Avoid_: mod, add-on.

**Plugin Registry**: The only source of plugins, holding identity, location, hash, compatibility, and permissions.
_Avoid_: install list, bundle folder.

**Manifest**: A plugin's declaration of identity, compatibility, entry, and permissions.
_Avoid_: metadata, config.

**Opt-in**: Membership in the enable list that loads a non-default plugin.
_Avoid_: install, manual download.

**Storyline Plugin**: A narrative-only plugin that registers a Storyline, logs consequences, and grants no resources.
_Avoid_: quest pack, dialogue pack.

**Storyline**: The definition a Storyline Plugin registers: a small branching set of Scenes.
_Avoid_: quest, campaign.

**Scene**: One actor–verb–target triplet in a Storyline.
_Avoid_: beat, node.

**Actor**: The subject of a Scene's chain.
_Avoid_: speaker.

**Verb**: The action word of a Scene. On a branch, it names the next Game Action the player must perform.
_Avoid_: Game Action, action id.

**Game Action**: A real Voyage action that can satisfy a Trigger.
_Avoid_: Verb, narrative verb.

**Target**: The object of a Scene's chain.
_Avoid_: object, victim.

**Outcome**: The consequence recorded for a Scene.
_Avoid_: result, reward.

**Trigger**: An event filter that starts a Storyline or resolves a Branch.
_Avoid_: condition, listener.

**Choice**: A player selection that advances a Scene. On the entry Scene, it selects which Verb to wait for.
_Avoid_: answer, resolution.

**Branch**: A pair of Storyline paths keyed to distinct Game Actions.
_Avoid_: fork, route.

**X-verb-Y chain**: The authoring rule: a Scene states `A verb B`; a follow-up reuses A or B with a new Actor.
_Avoid_: triplet chain, actor-verb-target rule.

**Story Progress**: The state of a Storyline: active or complete, with a waiting flag for a Branch.
_Avoid_: quest state, progress flag.

**Trace**: The record of Scenes played and Choices taken.
_Avoid_: history, journal.
