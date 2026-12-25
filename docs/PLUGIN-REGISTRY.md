# Plugin registry

The registry is the only source of plugins. There is no manual `.zip` install in the UI; all plugins are fetched from the registry, hash-verified, and checked against their manifest before mounting.

## Schema

`public/plugins/registry.json` (served as `./plugins/registry.json`):

```json
{
  "version": 1,
  "plugins": [
    {
      "id": "rift-salvager",
      "name": "Rift Salvager",
      "version": "1.0.0",
      "description": "Short player-facing summary.",
      "defaultEnabled": true,
      "source": "./rift-salvager.zip",
      "sha256": "<64 lowercase hex chars>",
      "bytes": 1195,
      "minApi": 6,
      "permissions": []
    }
  ]
}
```

`version` must be `1`. `id`, `name`, `version`, `description`, `defaultEnabled`, `source`, `sha256`, `bytes`, `minApi`, and `permissions` are required on every entry. `hidden` is an optional boolean (default `false`): a hidden entry stays in the audited catalog and can still be fetched by the tutorial flow, but the cargo bay does not offer it as a crate. `sessionOnly` is an optional boolean (default `false`): a session-only entry mounts only through `attach(..., { persist: false })` (the tutorial) and is never durable membership, even if a legacy enable list still contains its id. `bytes` is the zip size, used to size the departure-screen cargo crate. The registry is validated on load; an invalid document is rejected.

## Source resolution

`source` is resolved relative to the registry URL (`registryUrl`), so a registry at `./plugins/registry.json` with `source: "./foo.zip"` fetches `./plugins/foo.zip` from the same origin. The registry itself is loaded from `import.meta.env.VITE_PLUGIN_REGISTRY || "./plugins/registry.json"`.

## Verification and manifest checks

For every plugin the host:

1. Downloads the zip from `source` and verifies its **SHA-256** against `sha256`. A mismatch rejects the plugin; it is never mounted or enabled.
2. Reads `manifest.json` from the verified zip and requires `minApi` and `permissions` to equal the registry entry. A mismatch rejects the plugin.
3. Only then calls `host.loadZip(bytes)`.

Failures are logged to the game log and shown in the Plugins panel. A rejected plugin is never silently enabled.

## Default and opt-in behavior

- First run (no stored enable list): entries with `defaultEnabled: true` **and** a compatible `minApi` are enabled and loaded. Everything else is shown in the panel as disabled but visible.
- Later runs: only ids in the stored enable list are loaded. Each is still re-downloaded, hash-verified, and manifest-checked on every load.
- Toggling a plugin on re-runs the full verification + manifest check + load. On failure the plugin stays in the enable list but is reported as failed, with the reason shown in the plugins panel; it is not mounted. Toggling off disables and unmounts it.

## Custom registry

Set `VITE_PLUGIN_REGISTRY` at build time (see `.env.example`):

```
VITE_PLUGIN_REGISTRY=./plugins/registry.json
```

If the registry cannot be fetched or fails validation, the game logs a clear error and continues with zero plugins.

## CSP limitation

The browser's Content Security Policy applies to registry and zip fetches. A custom registry must be **same-origin** with the game unless the host widens its `connect-src` directive to allow the remote origin; otherwise the fetch is blocked before validation runs.

## No manual install

The old file-picker and stored-zip path were removed. Plugins can only come from the registry.

## Decisions

- **Host API version chain.** v1 `85416f6` (worker sandbox), v2 `1d15016`
  (storyline registration), v3 `d208f05` (cutscene registration), v4 `06e9612`
  (lifecycle break: `plugin.mount(api)`/`unmount()` only), v5 `b9f3bc4`
  (resource units ÷5), v6 `0019ca6` (breaking state snapshot:
  `module`/`carriage`/`crew` → `modules`/`carriages`, plus
  `requiresCarriages`; host API v6, `HOST_API_VERSION=6`, and
  `MIN_SUPPORTED_API_VERSION=6`). The v4, v5, and v6 changes are breaking API
  changes. Status: recorded in commit bodies.
- **No backward compatibility for the lifecycle break.** "Nothing existing.
  NO backward compat" (2026-11-09, after asking for
  `plugin.mount()`/`unmount()` the same day); an assistant-proposed
  compatibility adapter was passed over. Status: user-explicit.
- **Registry is the sole runtime truth.** The maintainer dismissed a November
  registry session's output as "half-baked" (2026-11-24), then
  settled the current model on 2026-12-06: the registry is the only source
  that can be centralised and audited, and the host cross-checks manifests
  against it (2026-12-06). Earlier manual `.zip` install was
  removed in `a806ec7`. Status: user-explicit (December ruling).
- **Permissions are a closed, flat set.** The four `voyage:*` permissions
  landed with the plugin system in `85416f6`; `net:fetch` joined them the
  same day in `fc9d8c0`; the `*` wildcard is also accepted
  (`src/game/pluginPermissions.ts`). Permissions are declared per plugin and
  validated by the host; there is no per-permission enable toggle — the host
  grants the whole plugin. Status: agent-assumed; the maintainer asked whether
  permissions form a tree with per-permission toggles (2026-12-06)
  and no ruling or acceptance followed the agent's flat answer (2026-12-06).
