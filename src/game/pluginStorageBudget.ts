import { PLUGIN_STORAGE_BUDGET } from "./policy";

declare const fittedHostStorageBrand: unique symbol;

/** Host storage proven to fit the shared budget; only fitHostStorage can produce it. */
export type FittedHostStorage = Record<string, Record<string, unknown>> & {
  readonly [fittedHostStorageBrand]: true;
};

export interface HostStorageFit {
  storage: FittedHostStorage;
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
export function fitHostStorage(storage: Record<string, Record<string, unknown>>): HostStorageFit {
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
  return { storage: fitted as FittedHostStorage, dropped };
}
