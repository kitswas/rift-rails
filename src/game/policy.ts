// Maintainer-owned boundary caps: the one home for limits that guard
// untrusted plugin, registry and save input.
//
// Values live here unchanged from the modules that enforced them. This file is
// dependency-free on purpose: worker, host and save code can all import it
// without pulling in a module graph.

// ---- Plugin host ----

/** Longest label (and cutscene choice) text a plugin may register; 128 fits one UI line. */
export const MAX_LABEL_CHARS = 128;

/** Longest plugin log line kept; 500 bounds the story log and DOM without losing context. */
export const MAX_LOG_CHARS = 500;

/** Most resource rules in one action list; 20 bounds per-registration validation work. */
export const MAX_RULES = 20;

/** Most keys in an action's requires map; 20 bounds the map a worker can send. */
export const MAX_REQUIRES = 20;

/** Ceiling for an uncapped resource adjustment; 100000 stays well under the grant cap. */
export const MAX_RESOURCE_VALUE = 100000;

/** Worker log lines per plugin per window; beyond 20 they are dropped to protect the log and DOM. */
export const MAX_LOGS_PER_WINDOW = 20;

/** Time a plugin gets to mount before the host stops it; 5000 covers worker startup. */
export const PLUGIN_MOUNT_TIMEOUT_MS = 5000;

/** Time unmount may run before the worker is terminated; 1000 keeps unload responsive. */
export const PLUGIN_SHUTDOWN_TIMEOUT_MS = 1000;

// ---- Plugin grants ----

/** Largest amount in one grant (single op or rule total); 1000000 bounds one plugin mutation. */
export const MAX_GRANT_AMOUNT = 1_000_000;

/** Resource units one plugin may grant per window; 10000 caps runaway loops without starving play. */
export const MAX_GRANT_PER_PLUGIN_PER_WINDOW = 10000;

/** Grant calls one plugin may make per window; 50 stops request floods while allowing bursts. */
export const MAX_GRANTS_PER_PLUGIN_PER_WINDOW = 50;

/** Fixed per-plugin one-second window for grant budgets (not tied to emitted events). */
export const GRANT_WINDOW_MS = 1000;

// ---- Plugin artifacts ----

/** Largest plugin zip the registry may list and the host will mount; 5 MiB fits a bundled entry plus assets. */
export const MAX_PLUGIN_ZIP_BYTES = 5 * 1024 * 1024;

/** Largest total uncompressed size in a zip; matches the zip ceiling so expansion cannot bypass it. */
export const MAX_PLUGIN_UNCOMPRESSED_BYTES = 5 * 1024 * 1024;

/** Largest single file (the entry module) in a zip; 1 MiB bounds the source a worker must parse. */
export const MAX_PLUGIN_ENTRY_BYTES = 1 * 1024 * 1024;

/** Largest manifest.json in a zip; 64 KiB is far beyond what the manifest shape needs. */
export const MAX_PLUGIN_MANIFEST_BYTES = 64 * 1024;

/** Most files in a plugin zip; 100 stops archive bombs while leaving room for a real bundle. */
export const MAX_PLUGIN_ZIP_FILES = 100;

// ---- Plugin storage ----

/**
 * One budget for plugin storage. PluginHost enforces it on live writes and
 * restores; SaveSystem reads legacy payloads under the looser ceiling and
 * hands them to the same fitter.
 */
export const PLUGIN_STORAGE_BUDGET = {
  maxKeyChars: 128,
  maxValueBytes: 64 * 1024,
  maxKeysPerPlugin: 100,
  maxBytesPerPlugin: 256 * 1024,
  maxBytesAll: 1024 * 1024,
} as const;

/** Ceiling for saves written before host and save shared a budget; 2 MiB keeps old archives loading. */
export const LEGACY_HOST_STORAGE_READ_BYTES = 2 * 1024 * 1024;

/** Legacy cap on plugin bags in a save payload; 200 is the historical allowance old saves carry. */
export const LEGACY_HOST_STORAGE_BAGS = 200;

// ---- Save payload ----

/** Most entries in a persisted string array; 1000 bounds a corrupt or hand-edited save. */
export const MAX_ARRAY_LEN = 1000;

/** Plugin bags accepted in one payload; the legacy bag cap keeps old saves readable. */
export const MAX_PLUGIN_KEYS = LEGACY_HOST_STORAGE_BAGS;

/**
 * Bytes of host storage accepted from a save. This is the legacy read ceiling:
 * it accepts saves written before the host budget was shared, and the host
 * truncates to its own budget on restore, so reading stays non-tightening.
 */
export const MAX_HOST_STORAGE_BYTES = LEGACY_HOST_STORAGE_READ_BYTES;

/**
 * Longest imported save string parsed: twice the host ceiling leaves room for
 * voyage fields while keeping a hostile file from blocking the main thread.
 */
export const MAX_IMPORT_CHARS = MAX_HOST_STORAGE_BYTES * 2;

/** Most plugin ids in a saved pluginState bag; 200 is comfortably above any real plugin roster. */
export const MAX_PLUGIN_STATE_KEYS = 200;

/** Largest JSON for one plugin state/story bag; 64 KiB mirrors the largest live storage value. */
export const MAX_PLUGIN_FIELD_BYTES = 64 * 1024;

/** Most storyline keys accepted from a save; 32 matches the live storyline cap. */
export const MAX_STORY_KEYS = 32;

/** Longest choice trace kept per storyline; 16 matches the node cap so a valid route fits. */
export const MAX_STORY_TRACE = 16;

// ---- Plugin registry ----

/** Most plugins a registry catalog may list; 64 bounds what the UI and validation walk. */
export const MAX_PLUGINS = 64;

/** Longest plugin name from a registry entry; 128 keeps the catalog readable. */
export const MAX_NAME_CHARS = 128;

/** Longest version string; 64 covers semver plus build metadata. */
export const MAX_VERSION_CHARS = 64;

/** Longest description; 1024 allows a paragraph without ballooning the catalog. */
export const MAX_DESCRIPTION_CHARS = 1024;

/** Longest source URL; 1024 covers a signed CDN URL. */
export const MAX_SOURCE_CHARS = 1024;

/** Largest registry JSON fetched; 256 KiB bounds the main-thread parse. */
export const MAX_REGISTRY_JSON_CHARS = 256 * 1024;

/** Fetch timeout for registry and zip downloads; 5000 fails fast on a dead host. */
export const FETCH_TIMEOUT_MS = 5000;

// ---- Manifest paths ----

/** Longest entry path inside a plugin zip; 256 bounds the path the host resolves. */
export const MAX_PATH_CHARS = 256;

/** Longest single path segment; 128 keeps each segment a sane filename. */
export const MAX_SEGMENT_CHARS = 128;

// ---- Storylines ----

/** Largest storyline definition JSON; 64 KiB bounds a plugin-supplied story. */
export const MAX_STORY_BYTES = 64 * 1024;

/** Most nodes in one storyline; 16 bounds a story's branching graph. */
export const MAX_NODES = 16;

/** Most choices per node; 2 matches the dialogue UI's two-choice layout. */
export const MAX_CHOICES = 2;

/** Most storylines live at once (and in a save); 32 bounds the progress map and journal. */
export const MAX_STORIES = 32;

// ---- UI, timing and cargo tiers ----

/** Story log entries kept in the DOM; 200 bounds nodes without dropping recent context. */
export const MAX_LOG_ENTRIES = 200;

/** Floor for one crate's shelf width; 132 px keeps the cargo label readable. */
export const MIN_CRATE_PX = 132;

/** Fewest crate columns on the shelf; 2 keeps the bay usable on narrow screens. */
export const MIN_CRATE_COLUMNS = 2;

/** Most crate columns on the shelf; 4 stops crates from stretching too wide. */
export const MAX_CRATE_COLUMNS = 4;

/** Resize debounce for the art panel; 150 ms coalesces a drag into one redraw. */
export const ART_RESIZE_DEBOUNCE_MS = 150;

/** Time allowed for the Sonic Pi engine to boot; 20000 ms covers loading the runtime. */
export const BOOT_TIMEOUT_MS = 20000;

/** Fallback byte-size exponent for an unknown crate; 3 is the 1 KiB floor. */
export const MIN_EXPONENT = 3;

/** Byte-size exponent where a crate turns wide (10 KiB). */
export const WIDE_EXPONENT = 4;

/** Byte-size exponent where a crate turns heavy 2x2 (1 MiB). */
export const HEAVY_EXPONENT = 6;
