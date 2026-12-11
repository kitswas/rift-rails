# Corvus Tutorial Plugin

Bundled, optional tutorial plugin. Registers only the escort contract through
`api.registerMission`: steps `res`, `res`, `hunt` matching the fixed opening
runway, paying at the wp5 Sanctuary hub, once per voyage. Guidance lives in
the core mentor panel (`src/game/tutorial.ts`), which needs DOM access
plugins do not have; the panel is driven by this mission's acceptance and
payout.
Uses host API v5 lifecycle: `plugin.mount(api)` registers the mission and
`plugin.unmount()` runs before worker shutdown.

The title-screen **Tutorial** button loads this plugin for a standalone,
fully-guided tutorial voyage. It is never part of an ordinary voyage:
membership is not persisted into the normal enabled set.
