// The voyage document: its persisted shape, acceptance, migration and the one
// place that reads or writes the auto-save key.
import type { SerializedVoyage } from "./types";
import { isRecord } from "./guards";
import { validateVoyageSave } from "./voyageSave";
import { MAX_ARRAY_LEN, MAX_HOST_STORAGE_BYTES, MAX_IMPORT_CHARS, MAX_PLUGIN_KEYS } from "./policy";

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
  cloned["difficulty"] ??= "normal";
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
  warn?: ((msg: string, err?: unknown) => void) | undefined;
}

export class VoyageArchive {
  static readonly STORAGE_KEY = "rift_rails_auto_save";

  private readonly storage: StorageLike;
  private readonly warn: ((msg: string, err?: unknown) => void) | undefined;

  constructor(deps: VoyageArchiveDeps) {
    this.storage = deps.storage;
    this.warn = deps.warn;
  }

  /** Read the document without side effects; the caller decides what an unreadable archive means. */
  read(): ArchiveRead<PersistedPayload> {
    let raw: string | null;
    try {
      raw = this.storage.getItem(VoyageArchive.STORAGE_KEY);
    } catch {
      return { status: "corrupt", reason: "storage unavailable" };
    }
    if (!raw) return { status: "missing" };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { status: "corrupt", reason: "invalid JSON" };
    }
    if (!isRecord(parsed)) return { status: "corrupt", reason: "not an object" };
    const version = parsed["version"];
    if (version !== undefined && version !== SAVE_VERSION) {
      if (typeof version === "number") return { status: "unsupported-version", found: version };
      return { status: "corrupt", reason: "invalid version" };
    }
    const migrated = migrate(parsed);
    if (!migrated) return { status: "corrupt", reason: "invalid payload" };
    return { status: "ok", document: migrated };
  }

  write(doc: PersistedPayload): "ok" | "invalid" | "write-failed" {
    if (!isValidPayload(doc)) return "invalid";
    try {
      this.storage.setItem(VoyageArchive.STORAGE_KEY, JSON.stringify(doc));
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
    }
  }

  /** Migrated save as pretty JSON, or null when the archive is empty or unreadable. */
  exportDocument(): string | null {
    const result = this.read();
    if (result.status === "ok") return JSON.stringify(result.document, null, 2);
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
    return this.write(migrated);
  }

  hasDocument(): boolean {
    try {
      return !!this.storage.getItem(VoyageArchive.STORAGE_KEY);
    } catch {
      return false;
    }
  }
}
