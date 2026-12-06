// One home for the plugin artifact limits.
//
// The registry validates entries against these numbers and the host enforces
// them when it mounts a zip, so a listed plugin can never be too big to load.

/** Largest plugin zip the registry may list and the host will mount. */
export const MAX_PLUGIN_ZIP_BYTES = 5 * 1024 * 1024;

/** Largest total uncompressed size across every file in a plugin zip. */
export const MAX_PLUGIN_UNCOMPRESSED_BYTES = 5 * 1024 * 1024;

/** Largest single file (the entry module) inside a plugin zip. */
export const MAX_PLUGIN_ENTRY_BYTES = 1 * 1024 * 1024;

/** Largest manifest.json accepted inside a plugin zip. */
export const MAX_PLUGIN_MANIFEST_BYTES = 64 * 1024;

/** Most files a plugin zip may contain. */
export const MAX_PLUGIN_ZIP_FILES = 100;
