# Corvus Tutorial Plugin

Bundled, optional tutorial plugin. Registers Master Corvus's waypoint dialogue
through `api.registerCutscene` and his one-shot escort route through
`api.registerMission`; disabling the plugin removes both. The escort steps
(`res`, `res`, `hunt`) match the fixed opening runway, so accepting it at the
first hub pays at the Sanctuary hub.
Uses host API v5 lifecycle: `plugin.mount(api)` registers scenes and
`plugin.unmount()` runs before worker shutdown.

The departure-manifest **Escort Master Corvus** checkbox controls this plugin
for a new voyage. It is selected by default.
