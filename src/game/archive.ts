// The voyage document: its persisted shape, acceptance, migration and the one
// place that reads or writes the auto-save key.
import type { SerializedVoyage } from "./types";
import { DEFAULT_DIFFICULTY_ID } from "./types";
import { isRecord } from "./guards";
import { validateVoyageSave } from "./voyageSave";
import { MAX_ARRAY_LEN, MAX_IMPORT_CHARS, PLUGIN_STORAGE_BUDGET } from "./policy";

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

export type ArchiveRead<T> =
  | { status: "ok"; document: T }
  | { status: "missing" }
  | { status: "corrupt"; reason: string }
  | { status: "unsupported-version"; found: number };

export const SAVE_VERSION = 1;

function toStringArray(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > MAX_ARRAY_LEN) return [];
  return v.filter((x): x is string => typeof x === "string").slice(0, MAX_ARRAY_LEN);
}

function isValidPayload(v: unknown): v is PersistedPayload {
  if (!isRecord(v)) return false;
  if (!validateVoyageSave(v)) return false;
  // Plugin host storage rides in the same payload; cap it with the live host
  // budget so a tampered save cannot smuggle in more than a running host holds.
  const hostStorage = v["hostStorage"];
  if (hostStorage !== undefined) {
    if (!isRecord(hostStorage)) return false;
    for (const bag of Object.values(hostStorage)) {
      if (!isRecord(bag)) return false;
    }
    try {
      if ((JSON.stringify(hostStorage) ?? "").length > PLUGIN_STORAGE_BUDGET.maxBytesAll) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

function migrate(parsed: unknown): PersistedPayload | null {
  if (!isRecord(parsed)) return null;
  if (parsed["version"] !== undefined && parsed["version"] !== SAVE_VERSION) {
    return null;
  }
  const cloned = structuredClone(parsed);
  cloned["pluginState"] ??= {};
  cloned["storyProgress"] ??= {};
  cloned["completedMissions"] ??= [];
  // Optional field with a default: pre-difficulty saves stay valid, no version bump.
  cloned["difficulty"] ??= DEFAULT_DIFFICULTY_ID;
  if (!isValidPayload(cloned)) return null;
  const pluginState = { ...cloned.pluginState };
  const hostStorage = cloned.hostStorage ? structuredClone(cloned.hostStorage) : {};
  return {
    ...cloned,
    version: SAVE_VERSION,
    pluginState,
    hostStorage,
    enabledPlugins: toStringArray(cloned["enabledPlugins"]),
  };
}

export function migratePayload(parsed: unknown): PersistedPayload | null {
  return migrate(parsed);
}

export interface VoyageArchiveDeps {
  storage: StorageLike;
  log?: ((msg: string) => void) | undefined;
  warn?: ((msg: string, err?: unknown) => void) | undefined;
}

export class VoyageArchive {
  static readonly STORAGE_KEY = "rift_rails_auto_save";

  private readonly storage: StorageLike;
  private readonly log: ((msg: string) => void) | undefined;
  private readonly warn: ((msg: string, err?: unknown) => void) | undefined;
  /**
   * The one read for this instance's lifetime, shared by read() and
   * hasDocument(). Mutations invalidate it. The document is shared: callers
   * must treat it as readonly.
   */
  private cached: { result: ArchiveRead<PersistedPayload>; present: boolean } | null = null;

  constructor(deps: VoyageArchiveDeps) {
    this.storage = deps.storage;
    this.log = deps.log;
    this.warn = deps.warn;
  }

  /** Read the document without side effects; the caller decides what an unreadable archive means. */
  read(): ArchiveRead<PersistedPayload> {
    return this.ensureRead().result;
  }

  private ensureRead(): { result: ArchiveRead<PersistedPayload>; present: boolean } {
    this.cached ??= this.readDocument();
    return this.cached;
  }

  private readDocument(): { result: ArchiveRead<PersistedPayload>; present: boolean } {
    let raw: string | null;
    try {
      raw = this.storage.getItem(VoyageArchive.STORAGE_KEY);
    } catch {
      return { result: { status: "corrupt", reason: "storage unavailable" }, present: false };
    }
    if (!raw) return { result: { status: "missing" }, present: false };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { result: { status: "corrupt", reason: "invalid JSON" }, present: true };
    }
    if (!isRecord(parsed))
      return { result: { status: "corrupt", reason: "not an object" }, present: true };
    const version = parsed["version"];
    if (version !== undefined && version !== SAVE_VERSION) {
      if (typeof version === "number") {
        return { result: { status: "unsupported-version", found: version }, present: true };
      }
      return { result: { status: "corrupt", reason: "invalid version" }, present: true };
    }
    const migrated = migrate(parsed);
    if (!migrated)
      return { result: { status: "corrupt", reason: "invalid payload" }, present: true };
    this.log?.(`loaded waypoint ${migrated.jumpCount} (${migrated.difficulty ?? "normal"})`);
    return { result: { status: "ok", document: migrated }, present: true };
  }

  write(doc: PersistedPayload): "ok" | "invalid" | "write-failed" {
    if (!isValidPayload(doc)) return "invalid";
    try {
      this.storage.setItem(VoyageArchive.STORAGE_KEY, JSON.stringify(doc));
      this.cached = null;
      this.log?.(`saved waypoint ${doc.jumpCount}`);
      return "ok";
    } catch (e) {
      this.warn?.("Auto-save failed to write:", e);
      return "write-failed";
    }
  }

  clear(): void {
    try {
      this.storage.removeItem(VoyageArchive.STORAGE_KEY);
    } catch (e) {
      this.warn?.("Failed to clear auto-save:", e);
    } finally {
      this.cached = null;
    }
  }

  /** Migrated save as pretty JSON, or null when the archive is empty or unreadable. */
  exportDocument(): string | null {
    const result = this.read();
    if (result.status === "ok") {
      this.log?.(`exported save (waypoint ${result.document.jumpCount})`);
      return JSON.stringify(result.document, null, 2);
    }
    if (result.status === "missing") return null;
    if (result.status === "corrupt") {
      this.warn?.(`Failed to export auto-save: ${result.reason}`);
    } else {
      this.warn?.(`Failed to export auto-save: unsupported version ${result.found}`);
    }
    return null;
  }

  /** Validate an exported file and replace the archive with it. */
  importDocument(raw: string): SaveImportResult {
    if (raw.length > MAX_IMPORT_CHARS) return "too-large";
    let migrated: PersistedPayload | null;
    try {
      migrated = migrate(JSON.parse(raw));
    } catch {
      return "invalid";
    }
    if (!migrated) return "invalid";
    const result = this.write(migrated);
    if (result === "ok") this.log?.(`imported save (waypoint ${migrated.jumpCount})`);
    return result;
  }

  /** Whether the key holds anything, from the shared read; storage failures count as absent. */
  hasDocument(): boolean {
    return this.ensureRead().present;
  }
}
