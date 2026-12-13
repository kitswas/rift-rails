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

/** Ceiling for saves written before host and save shared a budget. */
export const LEGACY_HOST_STORAGE_READ_BYTES = 2 * 1024 * 1024;

/** Legacy cap on plugin bags in a save payload. */
export const LEGACY_HOST_STORAGE_BAGS = 200;

export interface FittedHostStorage {
  storage: Record<string, Record<string, unknown>>;
  /** True when at least one key, bag or byte did not fit. */
  dropped: boolean;
}

/** Define an own enumerable data property, so keys like "__proto__" cannot hit a setter. */
function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

/** Clamp host storage to the shared budget. The host remains the live authority. */
export function fitHostStorage(
  storage: Record<string, Record<string, unknown>>,
): FittedHostStorage {
  const fitted: Record<string, Record<string, unknown>> = {};
  let appBytes = 0;
  let dropped = false;
  let exhausted = false;
  for (const [id, bag] of Object.entries(storage)) {
    if (
      typeof id !== "string" ||
      id.length === 0 ||
      id.length > PLUGIN_STORAGE_BUDGET.maxKeyChars
    ) {
      dropped = true;
      continue;
    }
    if (!bag || typeof bag !== "object" || Array.isArray(bag)) {
      dropped = true;
      continue;
    }
    const fittedBag: Record<string, unknown> = {};
    let pluginBytes = 0;
    let keys = 0;
    for (const [key, value] of Object.entries(bag)) {
      if (keys >= PLUGIN_STORAGE_BUDGET.maxKeysPerPlugin) {
        dropped = true;
        break;
      }
      if (key.length === 0 || key.length > PLUGIN_STORAGE_BUDGET.maxKeyChars) {
        dropped = true;
        continue;
      }
      let cloned: unknown;
      let size = 0;
      try {
        cloned = structuredClone(value);
        size = JSON.stringify(cloned)?.length ?? 0;
      } catch {
        dropped = true;
        continue;
      }
      if (size > PLUGIN_STORAGE_BUDGET.maxValueBytes) {
        dropped = true;
        continue;
      }
      if (pluginBytes + size > PLUGIN_STORAGE_BUDGET.maxBytesPerPlugin) {
        dropped = true;
        break;
      }
      if (appBytes + size > PLUGIN_STORAGE_BUDGET.maxBytesAll) {
        dropped = true;
        exhausted = true;
        break;
      }
      setOwn(fittedBag, key, cloned);
      keys += 1;
      pluginBytes += size;
      appBytes += size;
    }
    if (exhausted) break;
    setOwn(fitted, id, fittedBag);
  }
  return { storage: fitted, dropped };
}
