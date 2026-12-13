import type { AudioPrefs, SerializedVoyage } from "./types";
import type { Voyage } from "./voyage";
import { validateVoyageSave } from "./voyageSave";
import type { SoundFXService } from "./audio";
import {
  fitHostStorage,
  LEGACY_HOST_STORAGE_BAGS,
  LEGACY_HOST_STORAGE_READ_BYTES,
} from "./pluginStorageBudget";

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface PersistedPayload extends SerializedVoyage {
  enabledPlugins: string[];
  version?: number;
  hostStorage?: Record<string, Record<string, unknown>>;
}

export type SaveImportResult = "ok" | "invalid" | "too-large" | "write-failed";

export const SAVE_VERSION = 1;
const MAX_ARRAY_LEN = 1000;
const MAX_PLUGIN_KEYS = LEGACY_HOST_STORAGE_BAGS;
// Legacy read ceiling: accepts saves written before the host budget was shared.
// The host truncates to its own budget on restore, so reading stays non-tightening.
const MAX_HOST_STORAGE_BYTES = LEGACY_HOST_STORAGE_READ_BYTES;
// Bound JSON.parse on imported files: twice the host ceiling leaves room for
// voyage fields while keeping a hostile file from blocking the main thread.
const MAX_IMPORT_CHARS = MAX_HOST_STORAGE_BYTES * 2;

export interface SaveDeps {
  storage: StorageLike;
  voyage: Voyage;
  getEnabledPlugins?: () => string[];
  getHostStorage?: () => Record<string, Record<string, unknown>>;
  restoreHostStorage?: (storage: Record<string, Record<string, unknown>>) => void;
  setTimeoutFn?: (cb: () => void, ms: number) => void;
  waitForIdle?: () => Promise<void>;
  sound?: Pick<SoundFXService, "prefsSnapshot">;
  log?: (msg: string) => void;
  warn?: (msg: string, err?: unknown) => void;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function toStringArray(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > MAX_ARRAY_LEN) return [];
  return v.filter((x): x is string => typeof x === "string").slice(0, MAX_ARRAY_LEN);
}

function isFiniteInRange(v: unknown, min: number, max: number): boolean {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

function isValidPayload(v: unknown): v is PersistedPayload {
  if (!isRecord(v)) return false;
  if (!validateVoyageSave(v)) return false;
  // Plugin host storage rides in the same payload; cap it so a tampered save
  // cannot smuggle unbounded data past the host's own budgets.
  const hostStorage = v["hostStorage"];
  if (hostStorage !== undefined) {
    if (!isRecord(hostStorage) || Object.keys(hostStorage).length > MAX_PLUGIN_KEYS) return false;
    for (const bag of Object.values(hostStorage)) {
      if (!isRecord(bag)) return false;
    }
    try {
      if ((JSON.stringify(hostStorage) ?? "").length > MAX_HOST_STORAGE_BYTES) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function deepClonePayload(v: unknown): unknown {
  return structuredClone(v);
}

function migrate(parsed: unknown): PersistedPayload | null {
  if (!isRecord(parsed)) return null;
  if (parsed["version"] !== undefined && parsed["version"] !== SAVE_VERSION) {
    return null;
  }
  const cloned = deepClonePayload(parsed) as Record<string, unknown>;
  cloned["pluginState"] ??= {};
  cloned["storyProgress"] ??= {};
  cloned["completedMissions"] ??= [];
  // Optional field with a default: pre-difficulty saves stay valid, no version bump.
  cloned["difficulty"] ??= "normal";
  if (!isValidPayload(cloned)) return null;
  const rawState: unknown = cloned["pluginState"];
  const pluginState: Record<string, unknown> = isRecord(rawState) ? { ...rawState } : {};
  const rawHost: unknown = cloned["hostStorage"];
  const hostStorage: Record<string, Record<string, unknown>> = isRecord(rawHost)
    ? (deepClonePayload(rawHost) as Record<string, Record<string, unknown>>)
    : {};
  return {
    ...(cloned as SerializedVoyage),
    version: SAVE_VERSION,
    pluginState,
    hostStorage,
    enabledPlugins: toStringArray(cloned["enabledPlugins"]),
  };
}

export function migratePayload(parsed: unknown): PersistedPayload | null {
  return migrate(parsed);
}

export class SaveSystem {
  static readonly STORAGE_KEY = "rift_rails_auto_save";
  static readonly AUDIO_KEY = "rift_rails_audio_prefs";

  private readonly storage: StorageLike;
  private readonly voyage: Voyage;
  private readonly getEnabledPlugins: (() => string[]) | undefined;
  private readonly getHostStorage: (() => Record<string, Record<string, unknown>>) | undefined;
  private readonly restoreHostStorage:
    | ((storage: Record<string, Record<string, unknown>>) => void)
    | undefined;
  private readonly setTimeoutFn: ((cb: () => void, ms: number) => void) | undefined;
  private readonly waitForIdle: (() => Promise<void>) | undefined;
  private readonly sound: Pick<SoundFXService, "prefsSnapshot"> | undefined;
  private readonly log: ((msg: string) => void) | undefined;
  private readonly warn: ((msg: string, err?: unknown) => void) | undefined;
  private saveQueue: Promise<void> | null = null;

  constructor(deps: SaveDeps) {
    this.storage = deps.storage;
    this.voyage = deps.voyage;
    this.getEnabledPlugins = deps.getEnabledPlugins;
    this.getHostStorage = deps.getHostStorage;
    this.restoreHostStorage = deps.restoreHostStorage;
    this.setTimeoutFn = deps.setTimeoutFn;
    this.waitForIdle = deps.waitForIdle;
    this.sound = deps.sound;
    this.log = deps.log;
    this.warn = deps.warn;
  }

  save(): void {
    const payload = this.voyage.serialize();
    const full: PersistedPayload = {
      ...payload,
      version: SAVE_VERSION,
      pluginState: { ...payload.pluginState },
      hostStorage: deepClonePayload(this.getHostStorage?.() ?? {}) as Record<
        string,
        Record<string, unknown>
      >,
      enabledPlugins: [...(this.getEnabledPlugins?.() ?? [])],
    };
    if (!isValidPayload(full)) {
      this.warn?.("Auto-save skipped: payload failed validation");
      return;
    }
    try {
      this.storage.setItem(SaveSystem.STORAGE_KEY, JSON.stringify(full));
      this.log?.("[CONDUIT] Voyage telemetry archived automatically.");
    } catch (e) {
      this.warn?.("Auto-save failed to write:", e);
    }
  }

  /**
   * Restore plugin host storage persisted via getHostStorage on save.
   * Legacy payloads are truncated to the shared host budget, never rejected.
   */
  applyHostStorage(storage?: Record<string, Record<string, unknown>> | null): void {
    if (!storage || !isRecord(storage)) return;
    const restore = this.restoreHostStorage;
    if (!restore) return;
    const { storage: fitted, dropped } = fitHostStorage(storage);
    if (dropped) this.warn?.("Plugin storage truncated to the host budget on restore.");
    restore(fitted);
  }

  /** Async-aware save: waits for in-flight plugin event handlers (e.g. afterJump grants) to settle before writing. */
  saveAsync(): Promise<void> {
    if (this.saveQueue) return this.saveQueue;
    this.saveQueue = new Promise<void>((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        try {
          this.save();
        } finally {
          this.saveQueue = null;
          resolve();
        }
      };
      // Safety cap: a stuck plugin must not block the save forever.
      if (this.setTimeoutFn) this.setTimeoutFn(done, 2000);
      else setTimeout(done, 2000);
      if (this.waitForIdle) {
        void this.waitForIdle().then(done, done);
      } else if (this.setTimeoutFn) {
        this.setTimeoutFn(done, 0);
      } else {
        setTimeout(done, 0);
      }
    });
    return this.saveQueue;
  }

  load(): PersistedPayload | null {
    try {
      const raw = this.storage.getItem(SaveSystem.STORAGE_KEY);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      const migrated = migrate(parsed);
      if (!migrated) {
        this.warn?.("Auto-save payload has an unsupported shape");
        return null;
      }
      // Pure read: the caller applies host storage once, before plugins mount.
      return migrated;
    } catch (e) {
      this.warn?.("Failed to parse auto-save:", e);
      return null;
    }
  }

  /** Migrated save as pretty JSON, or null when the archive is empty or unreadable. */
  exportSave(): string | null {
    try {
      const raw = this.storage.getItem(SaveSystem.STORAGE_KEY);
      if (!raw) return null;
      const migrated = migrate(JSON.parse(raw));
      return migrated ? JSON.stringify(migrated, null, 2) : null;
    } catch (e) {
      this.warn?.("Failed to export auto-save:", e);
      return null;
    }
  }

  /** Validate an exported file and replace the archive with it. */
  importSave(raw: string): SaveImportResult {
    if (raw.length > MAX_IMPORT_CHARS) return "too-large";
    let migrated: PersistedPayload | null;
    try {
      migrated = migrate(JSON.parse(raw));
    } catch {
      return "invalid";
    }
    if (!migrated) return "invalid";
    try {
      this.storage.setItem(SaveSystem.STORAGE_KEY, JSON.stringify(migrated));
      return "ok";
    } catch (e) {
      this.warn?.("Failed to import auto-save:", e);
      return "write-failed";
    }
  }

  saveAudioPrefs(prefs?: AudioPrefs): void {
    const toSave = prefs ?? this.sound?.prefsSnapshot();
    if (!toSave) return;
    try {
      this.storage.setItem(SaveSystem.AUDIO_KEY, JSON.stringify(toSave));
    } catch {
      // Persistent storage unavailable; audio prefs are non-essential.
    }
  }

  loadAudioPrefs(): AudioPrefs | null {
    try {
      const raw = this.storage.getItem(SaveSystem.AUDIO_KEY);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) return null;
      const prefs: AudioPrefs = {};
      if (
        parsed["mode"] === "rails" ||
        parsed["mode"] === "telemetry" ||
        parsed["mode"] === "none"
      ) {
        prefs.mode = parsed["mode"];
      }
      if (isFiniteInRange(parsed["ambientSlider"], 0, 100)) {
        prefs.ambientSlider = parsed["ambientSlider"] as number;
      }
      if (isFiniteInRange(parsed["sfxSlider"], 0, 100)) {
        prefs.sfxSlider = parsed["sfxSlider"] as number;
      }
      if (typeof parsed["muted"] === "boolean") prefs.muted = parsed["muted"];
      return prefs;
    } catch {
      return null;
    }
  }

  clear(): void {
    try {
      this.storage.removeItem(SaveSystem.STORAGE_KEY);
    } catch (e) {
      this.warn?.("Failed to clear auto-save:", e);
    }
  }

  hasSave(): boolean {
    try {
      return !!this.storage.getItem(SaveSystem.STORAGE_KEY);
    } catch {
      return false;
    }
  }
}
