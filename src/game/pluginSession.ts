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
import { devLog } from "./devLog";
import type { PluginExecutor, PluginStopReason } from "./workerProtocol";

export type PluginStatus =
  | "available"
  | "verifying"
  | "verified"
  | "enabled"
  | "mounting"
  | "ready"
  | "stopped"
  | "failed";

/** One plugin's shadow state. Running is a host fact, not stored here. */
export interface PluginRecord {
  /** The artifact was downloaded, hashed and matched to the registry. */
  verified: boolean;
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
  /** Host fact: the worker for this plugin is mounted right now. */
  running: boolean;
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

export interface PluginSessionDeps {
  mounter: PluginExecutor;
  registry?: () => PluginRegistry;
  registryUrl?: () => string;
  storage?: SettingsStorage;
  log?: (msg: string) => void;
  /** Wired to the save system so resume restores host storage before mounts. */
  restoreHostStorage?: (storage: Record<string, Record<string, unknown>> | undefined) => void;
}

const EMPTY_RECORD: PluginRecord = {
  verified: false,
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

/** Registry ids that mount per session only and never become durable membership. */
function sessionOnlyIds(registry: PluginRegistry): Set<string> {
  return new Set(registry.plugins.filter((entry) => entry.sessionOnly).map((entry) => entry.id));
}

export class PluginSession {
  private readonly mounter: PluginExecutor;
  private readonly registry: () => PluginRegistry;
  private readonly registryUrl: () => string;
  private readonly storage: SettingsStorage | null;
  private readonly log: (msg: string) => void;
  private readonly restoreHostStorage:
    | ((storage: Record<string, Record<string, unknown>> | undefined) => void)
    | undefined;
  private readonly records = new Map<string, PluginRecord>();
  /**
   * Members mounted for this session only. `persist: false` members never enter
   * ENABLED_KEY and are excluded from snapshots and saves by policy.
   */
  private readonly attached = new Map<string, { persist: boolean }>();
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
    this.restoreHostStorage = deps.restoreHostStorage;
  }

  // ---- Membership ----------------------------------------------------------

  /** Enabled ids exactly as stored. */
  get enabled(): string[] {
    return parseEnabled(this.storage?.getItem(ENABLED_KEY) ?? null);
  }

  /** Durable membership as the save sees it: session-only attaches are excluded by policy. */
  enabledForSave(): string[] {
    return this.durableEnabled();
  }

  private durableEnabled(): string[] {
    const sessionOnly = new Set(
      [...this.attached].filter(([, member]) => !member.persist).map(([id]) => id),
    );
    return this.enabled.filter((id) => !sessionOnly.has(id));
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
    const running = this.mounter.isPluginActive(id);
    return { id, enabled, ...record, running, status: deriveStatus(record, enabled, running) };
  }

  snapshot(): PluginSnapshot {
    const ids = new Set([...this.records.keys(), ...this.memberIds()]);
    const views: Record<string, PluginView> = {};
    for (const id of ids) views[id] = this.view(id);
    return { enabled: this.durableEnabled(), views };
  }

  /** Stored plus attached ids, for view enumeration only. */
  private memberIds(): string[] {
    return [...new Set([...this.enabled, ...this.attached.keys()])];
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

  private markFailed(id: string, reason: string): void {
    this.setRecord(id, { busy: false, reason });
  }

  private markStopped(id: string): void {
    // A requested stop is a fresh outcome: an older failure no longer describes it.
    this.setRecord(id, { busy: false, stopped: true, reason: "" });
  }

  /**
   * Apply a host stop notification. The host classifies the outcome; only an
   * intentional stop (disable) becomes "stopped", everything else is a
   * failure with its detail.
   */
  noteHostStop(id: string, reason: PluginStopReason): void {
    if (reason.outcome === "disabled") this.markStopped(id);
    else this.markFailed(id, reason.detail || reason.outcome);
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
   * Mount a plugin as a session member. `persist: false` keeps it out of
   * ENABLED_KEY, snapshots and saves; only attach can create such a member.
   */
  async attach(id: string, bytes: ArrayBuffer, opts: { persist?: boolean } = {}): Promise<void> {
    const persist = opts.persist ?? true;
    if (!this.mounter.isPluginActive(id)) {
      await this.mounter.waitUntilStopped(id);
      const manifest = await this.mounter.loadZip(bytes);
      if (manifest.id !== id) {
        this.mounter.disable(manifest.id, "attach-mismatch");
        throw new Error(`plugin package id mismatch: expected ${id}, got ${manifest.id}`);
      }
    }
    this.attached.set(id, { persist });
    if (persist) await this.update((enabled) => enabled.add(id));
    else this.emit();
  }

  /** Remove a session member. Session-only members never rewrite ENABLED_KEY. */
  async detach(id: string, reason: string): Promise<void> {
    const member = this.attached.get(id);
    this.attached.delete(id);
    this.mounter.disable(id, reason);
    if (member && !member.persist) this.emit();
    else await this.update((enabled) => enabled.delete(id));
    await this.mounter.waitUntilStopped(id);
  }

  /**
   * Turn a plugin on (verify + onboard) or off (disable + unsave). Membership
   * stays untouched when a mount fails: a broken mount must not unsave it.
   */
  async setEnabled(id: string, on: boolean): Promise<void> {
    if (!on) {
      this.attached.delete(id);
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
        devLog.warn("plugins", `verification failed: ${entry.id}`, msg);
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
      this.setRecord(entry.id, { busy: true, reason: "", stopped: false });
      try {
        await this.mounter.waitUntilStopped(entry.id);
        await this.mounter.loadZip(bytes);
        await this.update((enabled) => enabled.add(entry.id));
        this.attached.delete(entry.id);
        this.setRecord(entry.id, { busy: false, stopped: false, reason: "" });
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
    const firstRun = !this.hasStoredList();
    // A session-only id (the tutorial) is never durable membership: a legacy
    // stored copy is dropped before it can mount as a boot member.
    const sessionOnly = sessionOnlyIds(registry);
    const stored = this.enabled;
    const enabled = stored.filter((id) => !sessionOnly.has(id));
    if (enabled.length !== stored.length) {
      await this.update((next) => {
        for (const id of sessionOnly) next.delete(id);
      });
    }
    const targets = (
      firstRun
        ? registry.plugins.filter((entry) => entry.defaultEnabled && isEntryCompatible(entry))
        : registry.plugins.filter((entry) => enabled.includes(entry.id))
    ).filter((entry) => !sessionOnly.has(entry.id));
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
    const known = new Set(this.registry().plugins.map((entry) => entry.id));
    // The registry may have dropped a plugin since it mounted: unmount it even
    // though there is no entry left to iterate.
    for (const plugin of this.mounter.listPlugins?.() ?? []) {
      if (plugin.active && !known.has(plugin.id)) await this.setEnabled(plugin.id, false);
    }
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

  /** Disable every mounted plugin and wait for each worker to stop. */
  async shutdownAll(): Promise<void> {
    const mounted = this.mounter.listPlugins
      ? this.mounter
          .listPlugins()
          .filter((plugin) => plugin.active)
          .map((plugin) => plugin.id)
      : this.registry()
          .plugins.map((entry) => entry.id)
          .filter((id) => this.mounter.isPluginActive(id));
    for (const id of mounted) this.mounter.disable(id, "session-shutdown");
    await Promise.all(mounted.map((id) => this.mounter.waitUntilStopped(id)));
  }

  /**
   * Resume a saved voyage: stop everything, restore the saved host storage,
   * then reconcile to the saved membership. Resolves after the membership write
   * lands, so the caller can start the engine knowing cargo is final.
   */
  async resume(saved: {
    enabledPlugins?: string[];
    hostStorage?: Record<string, Record<string, unknown>> | null;
  }): Promise<void> {
    await this.shutdownAll();
    this.restoreHostStorage?.(saved.hostStorage ?? undefined);
    const sessionOnly = sessionOnlyIds(this.registry());
    const wanted = (saved.enabledPlugins ?? this.enabledForSave()).filter(
      (id) => !sessionOnly.has(id),
    );
    await this.reconcile(wanted);
    await this.flush();
  }
}

function deriveStatus(record: PluginRecord, enabled: boolean, running: boolean): PluginStatus {
  if (record.busy) return enabled ? "mounting" : "verifying";
  if (running) return "ready";
  if (record.reason) return "failed";
  if (record.stopped) return "stopped";
  if (record.verified) return enabled ? "enabled" : "verified";
  if (enabled) return "enabled";
  return "available";
}
