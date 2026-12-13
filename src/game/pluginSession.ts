// The one owner of plugin membership, lifecycle and in-flight operations.
//
// Storage is the source of truth for which plugins are enabled; this module is
// the only writer of that key. It serializes every mutation, remembers verified
// artifacts and in-flight verify/onboard runs, and notifies views.
//
// PluginHost stays the executor: it owns workers and plugin storage. Host stop
// notifications feed noteHostStop(), so the lifecycle here follows what the
// host actually did instead of being mirrored by hand at each call site.

import { fetchVerifiedPluginZip, isEntryCompatible } from "./pluginRegistry";
import type { PluginRegistry, PluginRegistryEntry } from "./pluginRegistry";
import { TUTORIAL_PLUGIN_ID } from "./tutorial";

export type PluginStatus =
  | "available"
  | "verifying"
  | "verified"
  | "enabled"
  | "mounting"
  | "ready"
  | "stopped"
  | "failed";

/** One plugin's shadow state. */
export interface PluginRecord {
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

export interface PluginView extends PluginRecord {
  id: string;
  enabled: boolean;
  status: PluginStatus;
}

export interface PluginSnapshot {
  enabled: string[];
  views: Record<string, PluginView>;
}

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const ENABLED_KEY = "rift.plugins.enabled";

/** Narrow surface the session needs from the host executor. */
export interface PluginMounter {
  isPluginActive(id: string): boolean;
  waitUntilReady(id: string): Promise<void>;
  loadZip(bytes: ArrayBuffer): Promise<unknown>;
  disable(id: string, reason: string): void;
  waitUntilStopped(id: string): Promise<void>;
}

export interface PluginSessionDeps {
  mounter: PluginMounter;
  registry?: () => PluginRegistry;
  registryUrl?: () => string;
  storage?: SettingsStorage;
  log?: (msg: string) => void;
}

const EMPTY_RECORD: PluginRecord = {
  verified: false,
  active: false,
  busy: false,
  reason: "",
  stopped: false,
};

const EMPTY_REGISTRY: PluginRegistry = { version: 1, plugins: [] };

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

function failureMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export class PluginSession {
  private readonly mounter: PluginMounter;
  private readonly registry: () => PluginRegistry;
  private readonly registryUrl: () => string;
  private readonly storage: SettingsStorage | null;
  private readonly log: (msg: string) => void;
  private readonly records = new Map<string, PluginRecord>();
  private readonly listeners = new Set<(snapshot: PluginSnapshot) => void>();
  /** Verified zips shared by every surface, so onboarding never re-downloads. */
  private readonly verifiedZips = new Map<string, ArrayBuffer>();
  /** In-flight per plugin id: a double click joins the same operation. */
  private readonly verifying = new Map<string, Promise<boolean>>();
  private readonly onboarding = new Map<string, Promise<void>>();
  /** Serializes read-modify-write so concurrent callers cannot lose a change. */
  private queue: Promise<void> = Promise.resolve();

  constructor(deps: PluginSessionDeps) {
    this.mounter = deps.mounter;
    this.registry = deps.registry ?? (() => EMPTY_REGISTRY);
    this.registryUrl = deps.registryUrl ?? (() => "./plugins/registry.json");
    this.storage =
      deps.storage ??
      (typeof localStorage === "undefined" ? null : (localStorage as SettingsStorage));
    this.log = deps.log ?? (() => {});
  }

  // ---- Membership ----------------------------------------------------------

  /** Enabled ids exactly as stored. */
  get enabled(): string[] {
    return parseEnabled(this.storage?.getItem(ENABLED_KEY) ?? null);
  }

  /** Membership as the save sees it: the tutorial is session-only until P4. */
  enabledForSave(): string[] {
    return this.ordinaryEnabled();
  }

  /** Every membership surface except the tutorial's session-only mount. */
  private ordinaryEnabled(): string[] {
    return this.enabled.filter((id) => id !== TUTORIAL_PLUGIN_ID);
  }

  /** True before anything was ever stored: first run may apply defaults. */
  hasStoredList(): boolean {
    return this.storage?.getItem(ENABLED_KEY) !== null;
  }

  isEnabled(id: string): boolean {
    return this.enabled.includes(id);
  }

  /** Resolves after every queued membership write has landed. */
  async flush(): Promise<void> {
    await this.queue;
  }

  private update(mutate: (enabled: Set<string>) => void): Promise<void> {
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

  // ---- Views ---------------------------------------------------------------

  view(id: string): PluginView {
    const record = this.records.get(id) ?? EMPTY_RECORD;
    const enabled = this.isEnabled(id);
    return { id, enabled, ...record, status: deriveStatus(record, enabled) };
  }

  snapshot(): PluginSnapshot {
    const ids = new Set([...this.records.keys(), ...this.enabled]);
    const views: Record<string, PluginView> = {};
    for (const id of ids) views[id] = this.view(id);
    return { enabled: this.enabled, views };
  }

  subscribe(listener: (snapshot: PluginSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  lifecycleOf(id: string): PluginStatus {
    return this.view(id).status;
  }

  isVerified(id: string): boolean {
    return this.view(id).verified;
  }

  /** Host fact, not the shadow record: the worker is mounted right now. */
  isRunning(id: string): boolean {
    return this.mounter.isPluginActive(id);
  }

  /** UI status for one registry entry. */
  statusOf(entry: PluginRegistryEntry): string {
    const lifecycle = this.lifecycleOf(entry.id);
    if (lifecycle === "failed") return "failed";
    if (!isEntryCompatible(entry)) return "incompatible";
    if (lifecycle === "ready" || lifecycle === "verified" || lifecycle === "enabled") {
      return "verified";
    }
    return "unverified";
  }

  isOn(entry: PluginRegistryEntry): boolean {
    return this.isEnabled(entry.id) && this.isRunning(entry.id);
  }

  private setRecord(id: string, patch: Partial<PluginRecord>): void {
    this.records.set(id, { ...(this.records.get(id) ?? EMPTY_RECORD), ...patch });
    this.emit();
  }

  private markVerifying(id: string): void {
    // A retry starts a new cycle: the old failure and stopped state are history.
    this.setRecord(id, { busy: true, reason: "", stopped: false });
  }

  private markVerified(id: string): void {
    this.setRecord(id, { verified: true, busy: false, reason: "" });
  }

  private markMounted(id: string): void {
    this.setRecord(id, { active: true, busy: false, stopped: false, reason: "" });
  }

  private markFailed(id: string, reason: string): void {
    this.setRecord(id, { busy: false, reason });
  }

  private markStopped(id: string): void {
    // A requested stop is a fresh outcome: an older failure no longer describes it.
    this.setRecord(id, { active: false, busy: false, stopped: true, reason: "" });
  }

  /**
   * Apply a host stop notification. The host classifies: an empty reason is an
   * intentional stop, anything else is a failure it detected on its own.
   */
  noteHostStop(id: string, reason: string): void {
    if (reason) this.markFailed(id, reason);
    else this.markStopped(id);
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  // ---- Operations ----------------------------------------------------------

  entry(id: string): PluginRegistryEntry | undefined {
    return this.registry().plugins.find((entry) => entry.id === id);
  }

  /**
   * Turn a plugin on (verify + onboard) or off (disable + unsave). Membership
   * stays untouched when a mount fails: a broken mount must not unsave it.
   */
  async setEnabled(id: string, on: boolean): Promise<void> {
    if (!on) {
      this.mounter.disable(id, "user-disabled");
      await this.update((enabled) => enabled.delete(id));
      this.log(`Plugin disabled: ${id}`);
      return;
    }
    const entry = this.entry(id);
    if (!entry) {
      this.log(`Plugin not in registry: ${id}`);
      return;
    }
    if (!(await this.verify(entry))) return;
    await this.onboard(entry);
  }

  /** Download and check hash + manifest. Nothing is mounted yet. */
  verify(entry: PluginRegistryEntry): Promise<boolean> {
    const running = this.verifying.get(entry.id);
    if (running) return running;
    const run = (async (): Promise<boolean> => {
      this.markVerifying(entry.id);
      try {
        if (!isEntryCompatible(entry)) throw new Error(`plugin ${entry.id} is incompatible`);
        const bytes =
          this.verifiedZips.get(entry.id) ??
          (await fetchVerifiedPluginZip(entry, this.registryUrl()));
        this.verifiedZips.set(entry.id, bytes);
        this.markVerified(entry.id);
        this.log(`Plugin verified: ${entry.id}`);
        return true;
      } catch (err) {
        const msg = failureMessage(err);
        this.markFailed(entry.id, msg);
        this.log(`Plugin verification failed: ${entry.id}: ${msg}`);
        return false;
      }
    })();
    this.verifying.set(entry.id, run);
    const clear = (): void => {
      if (this.verifying.get(entry.id) === run) this.verifying.delete(entry.id);
    };
    void run.then(clear, clear);
    return run;
  }

  /** Mount an already-verified crate and remember it as enabled. */
  onboard(entry: PluginRegistryEntry): Promise<void> {
    const running = this.onboarding.get(entry.id);
    if (running) return running;
    const run = (async (): Promise<void> => {
      // Already running (boot race, or enabled outside this screen): agree with it.
      if (this.mounter.isPluginActive(entry.id)) {
        await this.update((enabled) => enabled.add(entry.id));
        return;
      }
      const bytes = this.verifiedZips.get(entry.id);
      if (!bytes) {
        this.log(`Plugin not verified: ${entry.id}`);
        return;
      }
      try {
        await this.mounter.waitUntilStopped(entry.id);
        await this.mounter.loadZip(bytes);
        await this.update((enabled) => enabled.add(entry.id));
        this.log(`Plugin enabled: ${entry.id}`);
      } catch (err) {
        // Keep the id persisted: a failed mount must not silently unsave a plugin.
        const msg = failureMessage(err);
        this.markFailed(entry.id, msg);
        this.log(`Plugin enable failed: ${entry.id}: ${msg}`);
      }
    })();
    this.onboarding.set(entry.id, run);
    const clear = (): void => {
      if (this.onboarding.get(entry.id) === run) this.onboarding.delete(entry.id);
    };
    void run.then(clear, clear);
    return run;
  }

  /**
   * Boot the stored plugin set (or the compatible defaults on first run).
   * Returns the ids that actually mounted.
   */
  async boot(registry: PluginRegistry): Promise<string[]> {
    const enabled = this.ordinaryEnabled();
    const firstRun = !this.hasStoredList();
    const targets = firstRun
      ? registry.plugins.filter((entry) => entry.defaultEnabled && isEntryCompatible(entry))
      : registry.plugins.filter((entry) => enabled.includes(entry.id));
    const results = await Promise.allSettled(
      targets.map(async (entry) => {
        if (this.mounter.isPluginActive(entry.id)) {
          await this.mounter.waitUntilReady(entry.id);
          return entry.id;
        }
        await this.mounter.loadZip(await fetchVerifiedPluginZip(entry, this.registryUrl()));
        return entry.id;
      }),
    );
    const loaded: string[] = [];
    results.forEach((result, i) => {
      if (result.status === "fulfilled") {
        loaded.push(result.value);
      } else {
        this.log(
          `registry plugin failed: ${targets[i]?.id ?? "?"}: ${failureMessage(result.reason)}`,
        );
      }
    });
    // Boot is a mount too: record every plugin that is actually running, so the
    // panel does not read a live plugin as merely "enabled".
    for (const id of loaded) this.markMounted(id);
    // Commit the first-run list only when every default actually loaded: a
    // transient failure must be retried on the next boot, not silently skipped.
    const allLoaded = results.every((result) => result.status === "fulfilled");
    if (firstRun && registry.plugins.length > 0 && allLoaded) {
      await this.update((next) => {
        next.clear();
        for (const id of new Set([...enabled, ...loaded])) next.add(id);
      });
    }
    return loaded;
  }

  /** Make the mounted plugin set match `wantedIds` exactly, then persist it. */
  async reconcile(wantedIds: string[]): Promise<void> {
    const wanted = new Set(wantedIds);
    for (const entry of this.registry().plugins) {
      if (wanted.has(entry.id) && !this.mounter.isPluginActive(entry.id)) {
        await this.setEnabled(entry.id, true);
      } else if (!wanted.has(entry.id) && this.mounter.isPluginActive(entry.id)) {
        await this.setEnabled(entry.id, false);
      }
    }
    await this.update((enabled) => {
      enabled.clear();
      for (const id of wanted) enabled.add(id);
    });
  }

  /** Disable every mounted registry plugin and wait for each worker to stop. */
  async shutdownAll(): Promise<void> {
    const mounted = this.registry()
      .plugins.map((entry) => entry.id)
      .filter((id) => this.mounter.isPluginActive(id));
    for (const id of mounted) this.mounter.disable(id, "session-shutdown");
    await Promise.all(mounted.map((id) => this.mounter.waitUntilStopped(id)));
  }
}

function deriveStatus(record: PluginRecord, enabled: boolean): PluginStatus {
  if (record.reason) return "failed";
  if (record.busy) return enabled ? "mounting" : "verifying";
  if (record.active) return "ready";
  if (record.stopped) return "stopped";
  if (record.verified) return enabled ? "enabled" : "verified";
  if (enabled) return "enabled";
  return "available";
}
