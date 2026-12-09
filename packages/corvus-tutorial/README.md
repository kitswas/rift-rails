# Corvus Tutorial Plugin

Bundled, optional tutorial plugin. Registers only the escort contract through
`api.registerMission`: steps `res`, `res`, `hunt` matching the fixed opening
runway, paying at the wp5 Sanctuary hub, once per voyage. Guidance lives in
the core mentor panel (`src/game/tutorial.ts`), which needs DOM access
plugins do not have; the panel is driven by this mission's acceptance and
payout.
Uses host API v5 lifecycle: `plugin.mount(api)` registers the mission and
`plugin.unmount()` runs before worker shutdown.

The departure-manifest **Escort Master Corvus** checkbox controls this plugin
for a new voyage. It is selected by default.
