// The one owner of plugin membership and per-plugin lifecycle.
//
// storage is the source of truth for which plugins are enabled; this module is
// the only writer of that key, serializes every mutation, and notifies views.
// Views and the save system derive from a snapshot - localStorage is not an
// event bus.

export type PluginStatus =
  | "available"
  | "verifying"
  | "verified"
  | "enabled"
  | "mounting"
  | "ready"
  | "stopped"
  | "failed";

export interface PluginState {
  /** The artifact was downloaded, hashed and matched to the registry. */
  verified: boolean;
  /** The plugin is mounted and running in the host. */
  active: boolean;
  /** An operation (verify/mount/unmount) is in flight. */
  busy: boolean;
  /** Last failure reason; empty when healthy. Cleared by a retry. */
  reason: string;
  /** It was mounted and then turned off, rather than never started. */
  stopped: boolean;
}

export interface PluginSnapshot {
  enabled: string[];
  states: Record<string, PluginState>;
}

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const ENABLED_KEY = "rift.plugins.enabled";

const EMPTY_STATE: PluginState = {
  verified: false,
  active: false,
  busy: false,
  reason: "",
  stopped: false,
};

function parseEnabled(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

export class PluginSettings {
  private readonly storage: SettingsStorage | null;
  private readonly states = new Map<string, PluginState>();
  private readonly listeners = new Set<(snapshot: PluginSnapshot) => void>();
  /** Serializes read-modify-write so concurrent callers cannot lose a change. */
  private queue: Promise<void> = Promise.resolve();

  constructor(storage: SettingsStorage | null = null) {
    this.storage =
      storage ?? (typeof localStorage === "undefined" ? null : (localStorage as SettingsStorage));
  }

  /** Enabled ids, read from storage so every view sees the same list. */
  get enabled(): string[] {
    return parseEnabled(this.storage?.getItem(ENABLED_KEY) ?? null);
  }

  /** True before anything was ever stored: first run may apply defaults. */
  hasStoredList(): boolean {
    return this.storage?.getItem(ENABLED_KEY) !== null;
  }

  stateOf(id: string): PluginState {
    return this.states.get(id) ?? EMPTY_STATE;
  }

  isEnabled(id: string): boolean {
    return this.enabled.includes(id);
  }

  isVerified(id: string): boolean {
    return this.stateOf(id).verified;
  }

  isActive(id: string): boolean {
    return this.stateOf(id).active;
  }

  /** One lifecycle per plugin; `enabled` is a setting, `ready` is runtime. */
  lifecycleOf(id: string): PluginStatus {
    const state = this.stateOf(id);
    if (state.reason) return "failed";
    if (state.busy) return this.isEnabled(id) ? "mounting" : "verifying";
    if (state.active) return "ready";
    if (state.stopped) return "stopped";
    if (state.verified) return this.isEnabled(id) ? "enabled" : "verified";
    if (this.isEnabled(id)) return "enabled";
    return "available";
  }

  snapshot(): PluginSnapshot {
    const states: Record<string, PluginState> = {};
    for (const [id, state] of this.states) states[id] = { ...state };
    return { enabled: this.enabled, states };
  }

  subscribe(listener: (snapshot: PluginSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Serialized mutation of the enabled set. The only way it is written. */
  update(mutate: (enabled: Set<string>) => void): Promise<void> {
    const run = this.queue.then(() => {
      const next = new Set(this.enabled);
      mutate(next);
      try {
        this.storage?.setItem(ENABLED_KEY, JSON.stringify([...next]));
      } catch {
        // Storage unavailable (private mode): keep the session working.
      }
      this.emit();
    });
    this.queue = run.catch(() => {});
    return run;
  }

  setAll(ids: string[]): Promise<void> {
    return this.update((enabled) => {
      enabled.clear();
      for (const id of ids) enabled.add(id);
    });
  }

  enable(id: string): Promise<void> {
    return this.update((enabled) => enabled.add(id));
  }

  disable(id: string): Promise<void> {
    return this.update((enabled) => enabled.delete(id));
  }

  setState(id: string, patch: Partial<PluginState>): void {
    this.states.set(id, { ...this.stateOf(id), ...patch });
    this.emit();
  }

  markVerifying(id: string): void {
    // A retry starts a new cycle: the old failure and stopped state are history.
    this.setState(id, { busy: true, reason: "", stopped: false });
  }

  markVerified(id: string): void {
    this.setState(id, { verified: true, busy: false, reason: "" });
  }

  markFailed(id: string, reason: string): void {
    this.setState(id, { busy: false, reason });
  }

  markMounted(id: string): void {
    this.setState(id, { active: true, busy: false, stopped: false, reason: "" });
  }

  markStopped(id: string): void {
    // A requested stop is a fresh outcome: an older failure no longer describes it.
    this.setState(id, { active: false, busy: false, stopped: true, reason: "" });
  }

  /** Apply a host stop notification: a failure reason wins over a requested stop. */
  noteHostStop(id: string, reason: string): void {
    if (reason) this.markFailed(id, reason);
    else this.markStopped(id);
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}

/** One instance for the app; tests construct their own with a fake storage. */
export const pluginSettings = new PluginSettings();
