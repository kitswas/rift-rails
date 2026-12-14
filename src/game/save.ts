import type { AudioPrefs } from "./types";
import { isAmbientMode } from "./types";
import { isRecord } from "./guards";
import type { Voyage } from "./voyage";
import type { SoundFXService } from "./audio";
import { fitHostStorage } from "./pluginStorageBudget";
import type { FittedHostStorage } from "./pluginStorageBudget";
import type { TimerDeps, Timers } from "./timing";
import { makeTimers } from "./timing";
import { SAVE_VERSION, VoyageArchive } from "./archive";
import type { PersistedPayload, SaveImportResult, StorageLike } from "./archive";
import { devLog } from "./devLog";

export interface SaveDeps extends TimerDeps {
  storage: StorageLike;
  voyage: Voyage;
  getEnabledPlugins?: () => string[];
  getHostStorage?: () => Record<string, Record<string, unknown>>;
  restoreHostStorage?: (storage: FittedHostStorage) => void;
  waitForIdle?: () => Promise<void>;
  sound?: Pick<SoundFXService, "prefsSnapshot">;
  log?: (msg: string) => void;
  warn?: (msg: string, err?: unknown) => void;
}

function isFiniteInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

export class SaveSystem {
  static readonly AUDIO_KEY = "rift_rails_audio_prefs";

  private readonly storage: StorageLike;
  private readonly archive: VoyageArchive;
  private readonly voyage: Voyage;
  private readonly getEnabledPlugins: (() => string[]) | undefined;
  private readonly getHostStorage: (() => Record<string, Record<string, unknown>>) | undefined;
  private readonly restoreHostStorage: ((storage: FittedHostStorage) => void) | undefined;
  private readonly setTimeoutFn: Timers["setTimeoutFn"];
  private readonly waitForIdle: (() => Promise<void>) | undefined;
  private readonly sound: Pick<SoundFXService, "prefsSnapshot"> | undefined;
  private readonly warn: ((msg: string, err?: unknown) => void) | undefined;
  private saveQueue: Promise<void> | null = null;

  constructor(deps: SaveDeps) {
    this.storage = deps.storage;
    this.archive = new VoyageArchive({
      storage: deps.storage,
      log: deps.log,
      warn: deps.warn,
    });
    this.voyage = deps.voyage;
    this.getEnabledPlugins = deps.getEnabledPlugins;
    this.getHostStorage = deps.getHostStorage;
    this.restoreHostStorage = deps.restoreHostStorage;
    this.setTimeoutFn = makeTimers(deps).setTimeoutFn;
    this.waitForIdle = deps.waitForIdle;
    this.sound = deps.sound;
    this.warn = deps.warn;
  }

  save(): void {
    try {
      const payload = this.voyage.serialize();
      const full: PersistedPayload = {
        ...payload,
        version: SAVE_VERSION,
        pluginState: { ...payload.pluginState },
        hostStorage: structuredClone(this.getHostStorage?.() ?? {}),
        enabledPlugins: [...(this.getEnabledPlugins?.() ?? [])],
      };
      const result = this.archive.write(full);
      if (result === "invalid") {
        this.warn?.("Auto-save skipped: payload failed validation");
      }
    } catch (e) {
      this.warn?.("Auto-save failed to write:", e);
    }
  }

  /**
   * Delete the stored archive, warning first when this instance could not read
   * it. The engine calls this when it has no usable document but the key exists.
   */
  discardArchive(): void {
    const result = this.archive.read();
    if (result.status === "corrupt") {
      devLog.warn("archive", `deleting unreadable save: ${result.reason}`);
    } else if (result.status === "unsupported-version") {
      devLog.warn("archive", `deleting unreadable save: unsupported version ${result.found}`);
    }
    this.archive.clear();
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
    if (dropped) devLog.warn("plugins", "Plugin storage truncated to the host budget on restore.");
    restore(fitted);
  }

  /** Async-aware save: waits for in-flight plugin event handlers (e.g. afterJump grants) to settle before writing. */
  saveAsync(): Promise<void> {
    if (this.saveQueue) return this.saveQueue;
    const queue = new Promise<void>((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        try {
          this.save();
        } catch (err) {
          this.warn?.("Async save failed:", err);
        } finally {
          resolve();
        }
      };
      // Safety cap: a stuck plugin must not block the save forever.
      this.setTimeoutFn(done, 2000);
      if (this.waitForIdle) {
        void this.waitForIdle().then(done, done);
      } else {
        this.setTimeoutFn(done, 0);
      }
    });
    this.saveQueue = queue;
    // Clear after the promise is recorded: an injected timer may fire synchronously.
    void queue.then(() => {
      if (this.saveQueue === queue) this.saveQueue = null;
    });
    return queue;
  }

  load(): PersistedPayload | null {
    const result = this.archive.read();
    if (result.status === "ok") return result.document;
    if (result.status === "missing") return null;
    this.warn?.("Auto-save payload has an unsupported shape");
    return null;
  }

  /**
   * The archive document for the title screen, or null. An archive that exists
   * but cannot be read is discarded (warned and removed) so a hidden Continue
   * button never strands the player behind a dead save.
   */
  loadOrDiscard(): PersistedPayload | null {
    if (!this.hasSave()) return null;
    const document = this.load();
    if (!document) this.discardArchive();
    return document;
  }

  exportSave(): string | null {
    return this.archive.exportDocument();
  }

  importSave(raw: string): SaveImportResult {
    return this.archive.importDocument(raw);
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
      if (isAmbientMode(parsed["mode"])) {
        prefs.mode = parsed["mode"];
      }
      if (isFiniteInRange(parsed["ambientSlider"], 0, 100)) {
        prefs.ambientSlider = parsed["ambientSlider"];
      }
      if (isFiniteInRange(parsed["sfxSlider"], 0, 100)) {
        prefs.sfxSlider = parsed["sfxSlider"];
      }
      if (typeof parsed["muted"] === "boolean") prefs.muted = parsed["muted"];
      return prefs;
    } catch {
      return null;
    }
  }

  clear(): void {
    this.archive.clear();
  }

  hasSave(): boolean {
    return this.archive.hasDocument();
  }
}
