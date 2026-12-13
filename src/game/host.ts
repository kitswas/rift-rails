// PluginHost: main-thread authority that runs plugin zips in workers.
//
// The worker script is a Blob source string built here (bootstrap + the
// plugin's entry module + kickoff) and spawned with { type: "module" }.
// A plugin entry must define `const plugin = { mount(api), unmount() }` and be
// a single self-contained module: relative imports do not resolve from a blob.
// The game never appears in the worker: no DOM/window/localStorage, and all
// mutations flow through api.grant(), validated against manifest permissions.

import JSZip from "jszip";

import { GAME_DATA } from "./data";
import { ID_RE, isCompatible, ManifestError, parseManifest } from "./manifest";
import type { PluginManifest } from "./manifest";
import { MAX_GRANT_AMOUNT, WORKER_MSG } from "./workerProtocol";
import { ADJUSTABLE_RESOURCES } from "./resources";
import { GRANT_PERMISSIONS } from "./pluginPermissions";
import { WORKER_BOOTSTRAP } from "./workerBootstrap.generated";
import { fitHostStorage, PLUGIN_STORAGE_BUDGET } from "./pluginStorageBudget";
import { parsePluginKey, pluginKey } from "./pluginKey";
import type {
  GrantOp,
  HostDeps,
  HostMessage,
  PluginRuntime,
  RegisteredAction,
  RegisteredCutscene,
  RegisteredMission,
  RegisteredNode,
  RegisteredStoryline,
  StateSnapshot,
  WorkerMessage,
} from "./workerProtocol";
import {
  MAX_PLUGIN_ENTRY_BYTES as MAX_ENTRY_BYTES,
  MAX_PLUGIN_MANIFEST_BYTES as MAX_MANIFEST_BYTES,
  MAX_PLUGIN_UNCOMPRESSED_BYTES as MAX_ZIP_TOTAL_BYTES,
  MAX_PLUGIN_ZIP_BYTES as MAX_ZIP_BYTES,
  MAX_PLUGIN_ZIP_FILES as MAX_ZIP_FILES,
} from "./pluginLimits";

const {
  maxKeyChars: MAX_STORAGE_KEY,
  maxValueBytes: MAX_STORAGE_BYTES,
  maxKeysPerPlugin: MAX_STORAGE_KEYS,
  maxBytesPerPlugin: MAX_STORAGE_TOTAL_BYTES,
  maxBytesAll: MAX_STORAGE_ALL_BYTES,
} = PLUGIN_STORAGE_BUDGET;
export const MAX_LABEL_CHARS = 128;
export const MAX_LOG_CHARS = 500;
export const MAX_RULES = 20;
export const MAX_REQUIRES = 20;
export const MAX_RESOURCE_VALUE = 100000;
export const MAX_GRANT_PER_PLUGIN_PER_WINDOW = 10000;
export const MAX_GRANTS_PER_PLUGIN_PER_WINDOW = 50;
/** Fixed per-plugin one-second window for grant budgets (not tied to emitted events). */
const GRANT_WINDOW_MS = 1000;
/** Worker log lines allowed per plugin per window; beyond that they are dropped. */
const MAX_LOGS_PER_WINDOW = 20;
/** Phases where plugins must not mutate the game. Sourced from GAME_DATA so content overrides carry through. */
const BLOCKED_GRANT_PHASES: ReadonlySet<string> = new Set([
  GAME_DATA.phases.jumping,
  GAME_DATA.phases.dead,
  GAME_DATA.phases.stranded,
  GAME_DATA.phases.dialogue,
]);
export const PLUGIN_MOUNT_TIMEOUT_MS = 5000;
export const PLUGIN_SHUTDOWN_TIMEOUT_MS = 1000;

// ---- Worker source -------------------------------------------------------

export const WORKER_KICKOFF = `
try {
  self.__runtime.start(typeof plugin === "undefined" ? undefined : plugin);
} catch (err) {
  self.postMessage({ type: "${WORKER_MSG.fatal}", message: String((err && err.message) || err) });
}
`;

// ---- Host ------------------------------------------------------------------

interface PluginRecord {
  manifest: PluginManifest;
  worker: PluginRuntime;
  active: boolean;
  ready: boolean;
  stopping: boolean;
  /** Events posted to this worker that have not settled yet. */
  pendingEvents: number;
  stoppedWaiters: Array<() => void>;
  shutdownTimer: ReturnType<typeof setTimeout> | null;
  unloadAfterShutdown: boolean;
}

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  active: boolean;
  ready: boolean;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

/** Default PluginRuntime: a module Worker over a Blob URL. Owns the URL's lifetime. */
class WorkerRuntime implements PluginRuntime {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;

  constructor(
    private readonly worker: Worker,
    private readonly blobUrl: string,
  ) {
    worker.onmessage = (event) => this.onmessage?.(event);
    worker.onmessageerror = (event) => this.onmessageerror?.(event);
    worker.onerror = (event) => this.onerror?.(event);
  }

  postMessage(message: HostMessage): void {
    this.worker.postMessage(message);
  }

  terminate(): void {
    this.worker.terminate();
    URL.revokeObjectURL(this.blobUrl);
  }
}

function createWorkerRuntime(source: string): PluginRuntime {
  const blobUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  return new WorkerRuntime(new Worker(blobUrl, { type: "module" }), blobUrl);
}

function isValidRegId(id: unknown): id is string {
  return typeof id === "string" && ID_RE.test(id);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** True when value is JSON-cloneable (no functions, symbols, bigint, cycles). */
function isSerializable(v: unknown, depth = 0): boolean {
  if (depth > 10) return false;
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "undefined") return true;
  if (Array.isArray(v)) return v.every((x) => isSerializable(x, depth + 1));
  if (isRecord(v)) {
    return Object.values(v).every((x) => isSerializable(x, depth + 1));
  }
  return false;
}

interface SerializableRule {
  res: string;
  amount: number;
}

function parseRuleList(raw: unknown): SerializableRule[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_RULES) return null;
  const out: SerializableRule[] = [];
  let total = 0;
  for (const rule of raw) {
    if (!isRecord(rule)) return null;
    // Whitelist only: reject phase/dimId/engineTier/etc.
    if (typeof rule.res !== "string" || !ADJUSTABLE_RESOURCES.has(rule.res)) return null;
    // Amounts must be finite, >= 0, within the per-grant cap.
    if (
      typeof rule.amount !== "number" ||
      !Number.isFinite(rule.amount) ||
      rule.amount < 0 ||
      rule.amount > MAX_GRANT_AMOUNT
    ) {
      return null;
    }
    total += rule.amount;
    if (total > MAX_GRANT_AMOUNT) return null; // total grant cap
    out.push({ res: rule.res, amount: rule.amount });
  }
  return out;
}

function parseRequires(raw: unknown): Record<string, number | string> | null {
  if (raw === undefined) return {};
  if (!isRecord(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length > MAX_REQUIRES) return null;
  const out: Record<string, number | string> = {};
  for (const key of keys) {
    if (key.length === 0 || key.length > 32) return null;
    // Requires keys must be adjustable resources only (no phase/dimId/etc.).
    if (!ADJUSTABLE_RESOURCES.has(key)) return null;
    const value = raw[key];
    if (typeof value === "number") {
      if (!Number.isFinite(value) || value < 0 || value > MAX_GRANT_AMOUNT) return null;
      out[key] = value;
    } else if (typeof value === "string") {
      if (value.length > 128) return null;
      out[key] = value;
    } else {
      return null;
    }
  }
  return out;
}

/** Validate a serializable GameAction (worker form) or return null to reject. */
function parseActionDef(def: unknown): RegisteredAction | null {
  if (!isRecord(def)) return null;
  if (!isValidRegId(def.id)) return null;
  if (
    typeof def.label !== "string" ||
    def.label.trim().length === 0 ||
    def.label.length > MAX_LABEL_CHARS
  ) {
    return null;
  }
  const consumes = parseRuleList(def.consumes);
  if (consumes === null) return null;
  let produces: SerializableRule[] = [];
  if (def.produces !== undefined) {
    const parsed = parseRuleList(def.produces);
    if (parsed === null) return null;
    produces = parsed;
  }
  let failConsumes: SerializableRule[] = [];
  if (def.failConsumes !== undefined) {
    const parsed = parseRuleList(def.failConsumes);
    if (parsed === null) return null;
    failConsumes = parsed;
  }
  // Combined consumes + produces total must not exceed the grant cap.
  const combined =
    consumes.reduce((s, r) => s + r.amount, 0) +
    produces.reduce((s, r) => s + r.amount, 0) +
    failConsumes.reduce((s, r) => s + r.amount, 0);
  if (combined > MAX_GRANT_AMOUNT) return null;
  const requires = parseRequires(def.requires);
  if (requires === null) return null;
  for (const field of ["logSuccess", "logFail"] as const) {
    const value = def[field];
    if (value !== undefined && (typeof value !== "string" || value.length > MAX_LOG_CHARS)) {
      return null;
    }
  }
  if (def.isMenu !== undefined && typeof def.isMenu !== "boolean") return null;
  if (def.menuTarget !== undefined && typeof def.menuTarget !== "string") return null;
  if (def.uiClass !== undefined && (typeof def.uiClass !== "string" || def.uiClass.length > 64)) {
    return null;
  }
  if (!isSerializable(def)) return null;
  const normalized: Record<string, unknown> = {
    ...clone(def),
    id: def.id as string,
    label: def.label as string,
    consumes: consumes.map(({ res, amount }) => ({ res, amount: () => amount })),
    produces: produces.map(({ res, amount }) => ({ res, amount: () => amount })),
    failConsumes: failConsumes.map(({ res, amount }) => ({ res, amount: () => amount })),
    requires,
  };
  return normalized as unknown as RegisteredAction;
}

/** Validate a serializable mission definition or return null to reject. */
function parseMissionDef(def: unknown): RegisteredMission | null {
  if (!isRecord(def)) return null;
  if (!isValidRegId(def.id)) return null;
  if (
    typeof def.label !== "string" ||
    def.label.trim().length === 0 ||
    def.label.length > MAX_LABEL_CHARS
  ) {
    return null;
  }
  if (def.desc !== undefined && (typeof def.desc !== "string" || def.desc.length > 2048)) {
    return null;
  }
  if (def.repReq !== undefined && (typeof def.repReq !== "number" || def.repReq < 0)) return null;
  if (def.once !== undefined && typeof def.once !== "boolean") return null;
  if (!Array.isArray(def.steps) || def.steps.length === 0 || def.steps.length > 100) return null;
  if (
    !def.steps.every((step) => typeof step === "string" && step.length > 0 && step.length <= 128)
  ) {
    return null;
  }
  for (const field of ["rewardFlux", "rewardRep"] as const) {
    const value = def[field];
    if (
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > MAX_GRANT_AMOUNT)
    ) {
      return null;
    }
  }
  if (!isSerializable(def)) return null;
  return {
    ...clone(def),
    id: def.id,
    label: def.label,
    steps: [...def.steps],
  } as RegisteredMission;
}

/** Validate a serializable NodeDefinition (worker form) or return null to reject. */
function parseNodeDef(def: unknown): RegisteredNode | null {
  if (!isRecord(def)) return null;
  if (!isValidRegId(def.id)) return null;
  if (
    typeof def.label !== "string" ||
    def.label.trim().length === 0 ||
    def.label.length > MAX_LABEL_CHARS
  ) {
    return null;
  }
  if (def.desc !== undefined && (typeof def.desc !== "string" || def.desc.length > 2048)) {
    return null;
  }
  if (
    def.exploreCost !== undefined &&
    (typeof def.exploreCost !== "number" ||
      !Number.isFinite(def.exploreCost) ||
      def.exploreCost < 0)
  ) {
    return null;
  }
  if (def.isHub !== undefined && typeof def.isHub !== "boolean") return null;
  if (def.actions !== undefined) {
    if (!Array.isArray(def.actions) || def.actions.length > 64) return null;
    for (const a of def.actions) {
      if (!isValidRegId(a)) return null;
    }
  }
  if (!isSerializable(def)) return null;
  const normalized: Record<string, unknown> = {
    ...clone(def),
    id: def.id as string,
    label: def.label as string,
  };
  return normalized as unknown as RegisteredNode;
}

/** Reject non-zip responses before JSZip emits its opaque "end of central directory" error. */
export function assertZipBytes(buf: ArrayBuffer): void {
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  const valid =
    head.length === 4 &&
    head[0] === 0x50 &&
    head[1] === 0x4b &&
    [3, 5, 7].includes(head[2]!) &&
    [4, 6, 8].includes(head[3]!);
  if (!valid) throw new Error("plugin response is not a zip archive");
}

function zipFileSize(file: JSZip.JSZipObject | null): number | null {
  if (!file) return null;
  const data = (file as unknown as { _data?: { uncompressedSize?: unknown } })._data;
  if (data && typeof data.uncompressedSize === "number" && Number.isFinite(data.uncompressedSize)) {
    return data.uncompressedSize;
  }
  return null;
}

function maxHullFor(voyage: HostDeps["voyage"]): number {
  const any = voyage as unknown as Record<string, unknown>;
  const config = any["config"] as { MAX_HULL?: unknown } | undefined;
  if (
    config &&
    typeof config.MAX_HULL === "number" &&
    Number.isFinite(config.MAX_HULL) &&
    config.MAX_HULL > 0
  ) {
    return config.MAX_HULL;
  }
  if (typeof any["getMaxHull"] === "function") {
    try {
      const v = (any["getMaxHull"] as () => unknown).call(voyage);
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    } catch {
      // fall through to default
    }
  }
  return 100;
}

function maxEnergyFor(voyage: HostDeps["voyage"]): number {
  const any = voyage as unknown as Record<string, unknown>;
  if (typeof any["getMaxEnergy"] === "function") {
    try {
      const v = (any["getMaxEnergy"] as () => unknown).call(voyage);
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    } catch {
      // fall through
    }
  }
  const config = any["config"] as { START_ENERGY?: unknown } | undefined;
  let start = 2;
  if (config && typeof config.START_ENERGY === "number" && Number.isFinite(config.START_ENERGY)) {
    start = config.START_ENERGY;
  }
  let tier = 0;
  const state = any["state"] as { engineTier?: unknown } | undefined;
  if (state && typeof state.engineTier === "number" && Number.isFinite(state.engineTier)) {
    tier = state.engineTier;
  } else {
    try {
      const snap = voyage.getSnapshot() as unknown as Record<string, unknown>;
      if (typeof snap["engineTier"] === "number" && Number.isFinite(snap["engineTier"] as number)) {
        tier = snap["engineTier"] as number;
      }
    } catch {
      // keep 0
    }
  }
  return Math.max(0, start + tier);
}

function resourceCap(resource: string, deps: HostDeps): number {
  // Injected caps win; the duck-typed helpers below are only a fallback for
  // stub voyages. shortcut: delete the fallback once every HostDeps injects caps.
  if (resource === "hull") return deps.getMaxHull?.() ?? maxHullFor(deps.voyage);
  if (resource === "energy") return deps.getMaxEnergy?.() ?? maxEnergyFor(deps.voyage);
  return MAX_RESOURCE_VALUE;
}

function currentResource(voyage: HostDeps["voyage"], resource: string): number | null {
  const any = voyage as unknown as Record<string, unknown>;
  const state = any["state"] as Record<string, unknown> | undefined;
  if (state && typeof state[resource] === "number") return state[resource] as number;
  try {
    const snap = voyage.getSnapshot() as unknown as Record<string, unknown>;
    const v = snap[resource];
    if (typeof v === "number") return v;
  } catch {
    return null;
  }
  return null;
}

function clampResource(value: number, cap: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(cap, Math.max(0, value));
}

/** Clamped + validated adjust; uses voyage.adjustResource when present. */
function applyAdjust(deps: HostDeps, resource: string, amount: number): void {
  const voyage = deps.voyage;
  const cap = resourceCap(resource, deps);
  const current = currentResource(voyage, resource);
  if (current === null || !Number.isFinite(current)) {
    throw new Error("voyage does not support adjustResource");
  }
  const next = clampResource(current + amount, cap);
  const delta = next - current;
  if (typeof voyage.adjustResource === "function") {
    voyage.adjustResource(resource, delta);
    try {
      voyage.enforceStateBounds?.();
    } catch {
      // helpers are best-effort here
    }
    const after = currentResource(voyage, resource);
    if (after !== null && after !== next) {
      const state = (voyage as unknown as { state?: Record<string, number> }).state;
      if (state && typeof state[resource] === "number") {
        state[resource] = next;
        try {
          voyage.enforceStateBounds?.();
        } catch {
          // ignore
        }
      }
    }
    return;
  }
  if (voyage.state) {
    const bag = voyage.state as unknown as Record<string, unknown>;
    if (typeof bag[resource] !== "number" || !Number.isFinite(bag[resource] as number)) {
      throw new Error("voyage does not support adjustResource");
    }
    bag[resource] = next;
    try {
      voyage.enforceStateBounds?.();
    } catch {
      // ignore
    }
    const after = bag[resource] as number;
    if (Number.isFinite(after) && (after < 0 || after > cap)) {
      bag[resource] = clampResource(after, cap);
    }
    return;
  }
  throw new Error("voyage does not support adjustResource");
}

export class PluginHost {
  private readonly deps: HostDeps;
  private readonly plugins = new Map<string, PluginRecord>();
  private readonly readyWaiters = new Map<
    string,
    { resolve: () => void; reject: (error: Error) => void }[]
  >();
  private readonly storage = new Map<string, Map<string, unknown>>();
  private readonly grantUsage = new Map<
    string,
    { windowStart: number; total: number; count: number }
  >();
  private pendingEvents = 0;
  /** Log-rate windows per plugin id. */
  private readonly logBudget = new Map<string, { start: number; count: number; warned: boolean }>();
  private readonly idleWaiters: (() => void)[] = [];
  private loadChain: Promise<unknown> = Promise.resolve();

  constructor(deps: HostDeps) {
    this.deps = deps;
    const sub = (event: string) =>
      deps.events.on(event, (payload: unknown) => {
        if (event === "onEnter") {
          const phase = (payload as { phase?: string } | null)?.phase;
          this.emit(phase ? (`onEnter:${phase}` as never) : ("onEnter" as never), payload);
        } else if (event === "onSave") {
          // No cross-plugin storage in the event payload; save path reads storage directly.
          this.emit("onSave", {});
        } else {
          this.emit(event as never, payload);
        }
      });
    for (const e of ["onEnter", "beforeAction", "afterAction", "afterJump", "onDeath", "onSave"]) {
      sub(e);
    }
  }

  /** Load, validate, and mount a plugin from a zip file. Serialized: concurrent mounts cannot race the plugins map. */
  loadZip(input: File | ArrayBuffer): Promise<PluginManifest> {
    const run = this.loadChain.then(() => {
      // Cargo is sealed once the voyage starts: never mount into a running run.
      if (this.deps.isLocked?.()) {
        throw new Error("plugin cargo is sealed for this voyage");
      }
      return this.loadZipInner(input);
    });
    this.loadChain = run.catch(() => undefined);
    return run;
  }

  private async loadZipInner(input: File | ArrayBuffer): Promise<PluginManifest> {
    const buf: ArrayBuffer =
      typeof File !== "undefined" && input instanceof File
        ? await input.arrayBuffer()
        : (input as ArrayBuffer);
    if (buf.byteLength > MAX_ZIP_BYTES) {
      throw new Error(`plugin zip too large (${buf.byteLength} bytes)`);
    }
    assertZipBytes(buf);

    const zip = await JSZip.loadAsync(buf);
    const allFiles = Object.values(zip.files).filter((f) => !f.dir);
    if (allFiles.length > MAX_ZIP_FILES) {
      throw new Error(`plugin zip has too many files (${allFiles.length})`);
    }
    let totalUncompressed = 0;
    for (const file of allFiles) {
      const size = zipFileSize(file);
      if (size !== null) {
        if (size < 0) throw new Error(`plugin zip has invalid file size: ${file.name}`);
        totalUncompressed += size;
        if (totalUncompressed > MAX_ZIP_TOTAL_BYTES) {
          throw new Error(`plugin zip too large (${totalUncompressed} bytes uncompressed)`);
        }
      }
    }
    const manifestFile = zip.file("manifest.json");
    if (!manifestFile) throw new ManifestError(["manifest.json missing from zip"]);
    const manifestSize = zipFileSize(manifestFile);
    if (manifestSize !== null && manifestSize > MAX_MANIFEST_BYTES) {
      throw new Error(`manifest.json too large (${manifestSize} bytes)`);
    }
    const manifestText = await manifestFile.async("string");
    if (manifestText.length > MAX_MANIFEST_BYTES) {
      throw new Error(`manifest.json too large (${manifestText.length} chars)`);
    }
    const parsed: unknown = JSON.parse(manifestText);
    const manifest = parseManifest(parsed); // includes HOST_API_VERSION check
    if (!isCompatible(manifest)) {
      throw new ManifestError([`requires host API >= ${manifest.minApi}`]);
    }
    const existing = this.plugins.get(manifest.id);
    if (existing?.stopping) throw new Error(`plugin is shutting down: ${manifest.id}`);
    if (existing?.active) throw new Error(`plugin already loaded: ${manifest.id}`);

    const entryFile = zip.file(manifest.entry);
    if (!entryFile) throw new ManifestError([`entry file not in zip: ${manifest.entry}`]);
    const entrySize = zipFileSize(entryFile);
    if (entrySize !== null && entrySize > MAX_ENTRY_BYTES) {
      throw new Error(`plugin entry too large (${entrySize} bytes)`);
    }
    const entrySource = await entryFile.async("string");
    if (entrySource.length > MAX_ENTRY_BYTES) {
      throw new Error(`plugin entry too large (${entrySource.length} chars)`);
    }

    const source =
      WORKER_BOOTSTRAP + "\n// ---- plugin entry ----\n" + entrySource + "\n" + WORKER_KICKOFF;
    const createRuntime = this.deps.createRuntime ?? createWorkerRuntime;
    const worker = createRuntime(source);

    const record: PluginRecord = {
      manifest,
      worker,
      active: true,
      ready: false,
      stopping: false,
      pendingEvents: 0,
      stoppedWaiters: [],
      shutdownTimer: null,
      unloadAfterShutdown: false,
    };
    this.plugins.set(manifest.id, record);
    if (!this.storage.has(manifest.id)) this.storage.set(manifest.id, new Map());

    worker.onmessage = (e: MessageEvent<WorkerMessage>) =>
      this.handleMessage(manifest.id, e.data, record);
    worker.onerror = (e: ErrorEvent) =>
      this.stopRecord(manifest.id, record, `worker error: ${e.message}`);
    worker.onmessageerror = () => this.stopRecord(manifest.id, record, "message decode error");

    const init: HostMessage = {
      type: WORKER_MSG.init,
      pluginId: manifest.id,
      permissions: manifest.permissions,
      snapshot: clone(this.deps.voyage.getSnapshot()),
    };
    const ready = this.waitUntilReady(manifest.id);
    const mountTimer = setTimeout(() => {
      this.stopRecord(manifest.id, record, "mount timed out");
    }, PLUGIN_MOUNT_TIMEOUT_MS);
    try {
      worker.postMessage(init);
      await ready;
    } catch (err) {
      this.stopRecord(
        manifest.id,
        record,
        `mount failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw err;
    } finally {
      clearTimeout(mountTimer);
    }
    if (!record.active) throw new Error(`plugin failed to mount: ${manifest.id}`);
    this.deps.log(`plugin loaded: ${manifest.id} (${manifest.name} ${manifest.version})`);
    return manifest;
  }

  /** Forward a game event to every active plugin worker. */
  emit(event: string, payload: unknown): void {
    const snapshot: StateSnapshot = clone(this.deps.voyage.getSnapshot());
    for (const record of this.plugins.values()) {
      if (!record.active || record.stopping) continue;
      const msg: HostMessage = { type: WORKER_MSG.event, event: event as never, payload, snapshot };
      record.worker.postMessage(msg);
      record.pendingEvents += 1;
      this.pendingEvents += 1;
    }
  }

  /** Disable a plugin, run unmount, then terminate; storage is kept for resume. */
  disable(id: string, reason: string): void {
    const record = this.plugins.get(id);
    if (!record) return;
    this.stopRecord(id, record, reason);
  }

  private stopRecord(id: string, record: PluginRecord, reason: string): void {
    if (!record.active || record.stopping) return;
    record.active = false;
    record.ready = false;
    record.stopping = true;
    this.resolveReadyWaiters(id, new Error(reason));
    this.deps.registry.removePlugin(id);
    this.deps.storylines?.removePlugin(id);
    this.deps.log(`plugin disabled: ${id} (${reason})`);
    record.shutdownTimer = setTimeout(() => {
      this.finishShutdown(id, record, "unmount timed out");
    }, PLUGIN_SHUTDOWN_TIMEOUT_MS);
    try {
      record.worker.postMessage({ type: WORKER_MSG.shutdown });
    } catch (err) {
      this.finishShutdown(id, record, `shutdown message failed: ${String(err)}`);
    }
  }

  private finishShutdown(id: string, record: PluginRecord, error?: string): void {
    if (!record.stopping) return;
    if (record.shutdownTimer !== null) clearTimeout(record.shutdownTimer);
    record.shutdownTimer = null;
    record.stopping = false;
    // The worker is about to die: its queued events will never report settled,
    // so discard them or whenIdle() (and every later save) waits forever.
    if (record.pendingEvents > 0) {
      this.pendingEvents = Math.max(0, this.pendingEvents - record.pendingEvents);
      record.pendingEvents = 0;
    }
    const waiters = record.stoppedWaiters;
    record.stoppedWaiters = [];
    for (const resolve of waiters) resolve();
    record.worker.terminate();
    if (error) this.deps.log(`plugin unmount incomplete: ${id} (${error})`);
    if (record.unloadAfterShutdown && this.plugins.get(id) === record) {
      this.plugins.delete(id);
      this.storage.delete(id);
      this.grantUsage.delete(id);
    }
    this.resolveIdleIfDone();
    this.deps.onChange?.(id);
  }

  /** Disable a plugin and drop its namespaced storage. */
  unload(id: string): void {
    const record = this.plugins.get(id);
    if (!record) return;
    record.unloadAfterShutdown = true;
    if (record.active) this.stopRecord(id, record, "unloaded");
    else if (!record.stopping) {
      this.plugins.delete(id);
      this.storage.delete(id);
      this.grantUsage.delete(id);
    }
  }

  isPluginActive(id: string): boolean {
    return this.plugins.get(id)?.active ?? false;
  }

  waitUntilReady(id: string): Promise<void> {
    const record = this.plugins.get(id);
    if (!record?.active || record.stopping) {
      return Promise.reject(new Error(`plugin is not active: ${id}`));
    }
    if (record.ready) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const waiters = this.readyWaiters.get(id) ?? [];
      waiters.push({ resolve, reject });
      this.readyWaiters.set(id, waiters);
    });
  }

  /** Resolves when a disabled plugin has fully shut down, so it can be reloaded safely. */
  waitUntilStopped(id: string): Promise<void> {
    const record = this.plugins.get(id);
    if (!record || !record.stopping) return Promise.resolve();
    return new Promise((resolve) => record.stoppedWaiters.push(resolve));
  }

  listPlugins(): PluginInfo[] {
    return [...this.plugins.values()].map((r) => ({
      id: r.manifest.id,
      name: r.manifest.name,
      version: r.manifest.version,
      active: r.active,
      ready: r.ready,
    }));
  }

  /** All plugin storage, keyed by plugin id (for the save path). */
  serializeAllStorage(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [id, map] of this.storage) {
      out[id] = Object.fromEntries(map);
    }
    return out;
  }

  /** Replace plugin storage wholesale from a save payload (per plugin id). */
  restoreHostStorage(storage: Record<string, Record<string, unknown>>): void {
    // Replace, never merge: a plugin that mounted early must not see stale data.
    const { storage: fitted, dropped } = fitHostStorage(storage);
    if (dropped) this.deps.log("plugin storage truncated to the shared budget");
    this.storage.clear();
    for (const [id, bag] of Object.entries(fitted)) {
      this.storage.set(id, new Map(Object.entries(bag)));
    }
  }

  /** Bytes of plugin storage across every plugin, for the global budget. */
  private storageBytes(exclude?: { id: string; key: string }): number {
    let total = 0;
    for (const [id, map] of this.storage) {
      for (const [key, value] of map) {
        if (exclude && exclude.id === id && exclude.key === key) continue;
        total += JSON.stringify(value)?.length ?? 0;
      }
    }
    return total;
  }

  // ---- Worker message handling ---------------------------------------------

  private handleMessage(id: string, msg: WorkerMessage, source?: PluginRecord): void {
    // e.data is only *typed* WorkerMessage: a worker can post anything (null, a
    // string, {}). Check the envelope before touching fields. This asserts the
    // envelope only; per-message payload fields are still trusted per their
    // declared WorkerMessage types.
    if (!isRecord(msg) || typeof msg.type !== "string") return;
    const record = source ?? this.plugins.get(id);
    if (!record) return;
    if (this.plugins.get(id) !== record && !record.stopping) return;
    if (msg.type === WORKER_MSG.unmounted) {
      this.finishShutdown(id, record);
      return;
    }
    if (msg.type === WORKER_MSG.unmountError) {
      this.finishShutdown(id, record, msg.message);
      return;
    }
    if (!record.active && !record.stopping) return;
    if (record.stopping && msg.type === WORKER_MSG.grant) {
      record.worker.postMessage({
        type: WORKER_MSG.grantResult,
        reqId: msg.reqId,
        ok: false,
        reason: "plugin is shutting down",
      });
      return;
    }
    if (
      record.stopping &&
      !(
        [
          WORKER_MSG.apiCall,
          WORKER_MSG.log,
          WORKER_MSG.storageGet,
          WORKER_MSG.storageSet,
          WORKER_MSG.eventSettled,
        ] as readonly string[]
      ).includes(msg.type)
    ) {
      return;
    }
    switch (msg.type) {
      case WORKER_MSG.ready:
        record.ready = true;
        this.resolveReadyWaiters(id);
        break;
      case WORKER_MSG.fatal:
        this.stopRecord(id, record, msg.message);
        break;
      case WORKER_MSG.apiCall:
        if (import.meta.env.DEV) {
          console.log(`[plugin-api] ${id}.${msg.method}`, {
            phase: msg.phase ?? "call",
            args: msg.args,
          });
        }
        break;
      case WORKER_MSG.log:
        if (this.allowLog(id)) {
          this.deps.log(`[${id}] ${String(msg.msg).slice(0, MAX_LOG_CHARS)}`);
        }
        break;
      case WORKER_MSG.registerAction:
        this.registerOne(id, "action", msg.def);
        break;
      case WORKER_MSG.registerNode:
        this.registerOne(id, "node", msg.def);
        break;
      case WORKER_MSG.registerStoryline:
        this.registerStoryline(id, msg.def);
        break;
      case WORKER_MSG.registerCutscene:
        this.registerCutscene(id, msg.def);
        break;
      case WORKER_MSG.registerMission:
        this.registerMission(id, msg.def);
        break;
      case WORKER_MSG.grant:
        this.handleGrant(id, msg.reqId, msg.op);
        break;
      case WORKER_MSG.storageGet:
        record.worker.postMessage({
          type: WORKER_MSG.storageResult,
          reqId: msg.reqId,
          value: clone(this.storage.get(id)?.get(msg.key)),
        });
        break;
      case WORKER_MSG.storageSet:
        this.handleStorageSet(id, msg.reqId, msg.key, msg.value);
        break;
      case WORKER_MSG.eventSettled:
        this.noteEventSettled(this.plugins.get(id));
        break;
    }
  }

  private noteEventSettled(record?: PluginRecord): void {
    // Only a plugin with an event actually in flight may settle one: otherwise a
    // forged settled message releases whenIdle() while another plugin still runs.
    if (!record || record.pendingEvents <= 0) return;
    record.pendingEvents -= 1;
    this.pendingEvents = Math.max(0, this.pendingEvents - 1);
    this.resolveIdleIfDone();
  }

  private resolveIdleIfDone(): void {
    if (this.pendingEvents !== 0) return;
    const waiters = this.idleWaiters.splice(0);
    for (const resolve of waiters) resolve();
  }

  /** Per-plugin log budget: a chatty plugin cannot flood the story log or the DOM. */
  private allowLog(id: string): boolean {
    const now = Date.now();
    const window = this.logBudget.get(id);
    if (!window || now - window.start >= GRANT_WINDOW_MS) {
      this.logBudget.set(id, { start: now, count: 1, warned: false });
      return true;
    }
    window.count += 1;
    if (window.count <= MAX_LOGS_PER_WINDOW) return true;
    if (!window.warned) {
      window.warned = true;
      this.deps.log(`[${id}] log rate limited`);
    }
    return false;
  }

  /** Resolves once every dispatched plugin event has settled in its worker. */
  whenIdle(): Promise<void> {
    if (this.pendingEvents === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  private registerOne(
    id: string,
    kind: "action" | "node",
    def: RegisteredAction | RegisteredNode,
  ): void {
    const parsed = kind === "action" ? parseActionDef(def) : parseNodeDef(def);
    if (parsed === null) {
      this.deps.log(`[${id}] rejected ${kind}: invalid definition`);
      return;
    }
    try {
      if (kind === "action") {
        this.deps.registry.registerAction(id, parsed as RegisteredAction);
      } else {
        const node = parsed as RegisteredNode;
        const actions = node.actions;
        this.deps.registry.registerNode(id, {
          ...node,
          ...(Array.isArray(actions)
            ? { actions: actions.map((actionId) => pluginKey(id, actionId)) }
            : {}),
        });
      }
    } catch (err) {
      this.deps.log(
        `[${id}] ${kind} registration failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private resolveReadyWaiters(id: string, error?: Error): void {
    const waiters = this.readyWaiters.get(id);
    if (!waiters) return;
    this.readyWaiters.delete(id);
    for (const waiter of waiters) {
      if (error) waiter.reject(error);
      else waiter.resolve();
    }
  }

  private registerMission(id: string, def: RegisteredMission): void {
    const parsed = parseMissionDef(def);
    if (parsed === null) {
      this.deps.log(`[${id}] rejected mission: invalid definition`);
      return;
    }
    if (!this.deps.registry.registerMission) {
      this.deps.log(`[${id}] rejected mission: host support unavailable`);
      return;
    }
    try {
      this.deps.registry.registerMission(id, parsed);
    } catch (err) {
      this.deps.log(
        `[${id}] mission registration failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private registerStoryline(id: string, def: RegisteredStoryline): void {
    if (!this.deps.storylines) {
      this.deps.log(`[${id}] rejected storyline: host support unavailable`);
      return;
    }
    try {
      this.deps.storylines.register(id, def);
    } catch (err) {
      this.deps.log(
        `[${id}] storyline registration failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private registerCutscene(id: string, def: RegisteredCutscene): void {
    if (
      !isRecord(def) ||
      !isValidRegId(def.id) ||
      !Array.isArray(def.beats) ||
      def.beats.length < 1 ||
      def.beats.length > 16 ||
      !def.beats.every(
        (beat) =>
          isRecord(beat) &&
          typeof beat.text === "string" &&
          beat.text.trim().length > 0 &&
          beat.text.length <= 2000 &&
          typeof beat.choiceA === "string" &&
          beat.choiceA.length <= MAX_LABEL_CHARS &&
          typeof beat.choiceB === "string" &&
          beat.choiceB.length <= MAX_LABEL_CHARS,
      ) ||
      (def.logSummary !== undefined &&
        (typeof def.logSummary !== "string" || def.logSummary.length > MAX_LOG_CHARS)) ||
      !isSerializable(def)
    ) {
      this.deps.log(`[${id}] rejected cutscene: invalid definition`);
      return;
    }
    try {
      this.deps.registry.registerCutscene(id, clone(def));
    } catch (err) {
      this.deps.log(
        `[${id}] cutscene registration failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private usageFor(id: string): { windowStart: number; total: number; count: number } {
    const now = Date.now();
    const existing = this.grantUsage.get(id);
    if (existing && now - existing.windowStart < GRANT_WINDOW_MS) return existing;
    const fresh = { windowStart: now, total: 0, count: 0 };
    this.grantUsage.set(id, fresh);
    return fresh;
  }

  /** Affordability for serializable numeric rules (function rules defer to voyage). */
  private checkNumericAfford(act: unknown, voyage: HostDeps["voyage"]): boolean {
    if (!isRecord(act)) return true;
    const consumes = act["consumes"];
    if (Array.isArray(consumes)) {
      for (const rule of consumes) {
        if (!isRecord(rule) || typeof rule["res"] !== "string") continue;
        const amount = rule["amount"];
        if (typeof amount !== "number") continue; // function rule: handled by voyage
        const current = currentResource(voyage, rule["res"]);
        if (current === null || current < amount) return false;
      }
    }
    const requires = act["requires"];
    if (isRecord(requires)) {
      for (const [key, need] of Object.entries(requires)) {
        if (typeof need === "number") {
          const current = currentResource(voyage, key);
          if (current === null || current < need) return false;
        } else if (typeof need === "string") {
          let held: unknown;
          const any = voyage as unknown as Record<string, unknown>;
          const state = any["state"] as Record<string, unknown> | undefined;
          if (state && key in state) held = state[key];
          else {
            try {
              held = (voyage.getSnapshot() as unknown as Record<string, unknown>)[key];
            } catch {
              return false;
            }
          }
          if (held !== need) return false;
        }
      }
    }
    return true;
  }

  /** Validate a grant against the manifest, then run via voyage callbacks. */
  private handleGrant(id: string, reqId: number, op: GrantOp): void {
    const reply = (ok: boolean, reason?: string) => {
      const record = this.plugins.get(id);
      if (!record?.active) return;
      const msg: HostMessage = {
        type: WORKER_MSG.grantResult,
        reqId,
        ok,
        ...(reason === undefined ? {} : { reason }),
      };
      record.worker.postMessage(msg);
    };

    const record = this.plugins.get(id);
    if (!record?.active) return;
    const perms = record.manifest.permissions;
    if (
      !op ||
      typeof op !== "object" ||
      typeof op.kind !== "string" ||
      !Object.hasOwn(GRANT_PERMISSIONS, op.kind)
    ) {
      reply(false, "unknown op");
      return;
    }
    if (!perms.includes("*") && !perms.includes(GRANT_PERMISSIONS[op.kind])) {
      reply(false, `missing permission ${GRANT_PERMISSIONS[op.kind]}`);
      return;
    }
    const usage = this.usageFor(id);
    if (usage.count >= MAX_GRANTS_PER_PLUGIN_PER_WINDOW) {
      reply(false, "grant rate limit exceeded");
      return;
    }
    usage.count += 1;
    try {
      const voyage = this.deps.voyage;
      const engine = this.deps.engine;
      let phaseNow = "";
      try {
        phaseNow = voyage.getSnapshot().phase ?? "";
      } catch {
        phaseNow = "";
      }
      if (BLOCKED_GRANT_PHASES.has(phaseNow)) {
        reply(false, `cannot grant while ${phaseNow}`);
        return;
      }
      switch (op.kind) {
        case "adjustResource": {
          if (!ADJUSTABLE_RESOURCES.has(op.resource)) {
            reply(false, `resource not adjustable: ${op.resource}`);
            return;
          }
          if (typeof op.amount !== "number" || !Number.isFinite(op.amount)) {
            reply(false, "amount out of range");
            return;
          }
          if (Math.abs(op.amount) > MAX_GRANT_AMOUNT) {
            reply(false, "amount out of range");
            return;
          }
          const nextTotal = usage.total + Math.abs(op.amount);
          if (nextTotal > MAX_GRANT_PER_PLUGIN_PER_WINDOW) {
            reply(false, "grant rate limit exceeded");
            return;
          }
          try {
            applyAdjust(this.deps, op.resource, op.amount);
          } catch (err) {
            reply(false, err instanceof Error ? err.message : String(err));
            return;
          }
          usage.total = nextTotal;
          engine?.notePluginMutation();
          reply(true);
          return;
        }
        case "executeAction": {
          if (typeof op.actionId !== "string" || op.actionId.length === 0) {
            reply(false, "actionId required");
            return;
          }
          let act: unknown;
          let hasLookup = false;
          const registry = this.deps.registry;
          const voyageRegistry = voyage.registry;
          const getAction =
            typeof registry.getAction === "function"
              ? registry.getAction.bind(registry)
              : typeof voyageRegistry?.getAction === "function"
                ? voyageRegistry.getAction.bind(voyageRegistry)
                : undefined;
          let actionId = pluginKey(id, op.actionId);
          if (getAction) {
            hasLookup = true;
            act = getAction(actionId);
            // Fallback only for base-game (un-namespaced) action ids; never another plugin's.
            if (!act && parsePluginKey(op.actionId) === null) {
              actionId = op.actionId;
              act = getAction(actionId);
            }
          }
          if (hasLookup && !act) {
            reply(false, `unknown action: ${actionId}`);
            return;
          }
          if (act !== undefined && act !== null) {
            const canAfford =
              typeof voyage.canAffordAction === "function"
                ? voyage.canAffordAction.bind(voyage)
                : undefined;
            if (canAfford) {
              let affordable = false;
              try {
                affordable = canAfford(act) === true;
              } catch {
                affordable = this.checkNumericAfford(act, voyage);
              }
              if (!affordable) {
                reply(false, "cannot afford action");
                return;
              }
            } else if (!this.checkNumericAfford(act, voyage)) {
              reply(false, "cannot afford action");
              return;
            }
          }
          if (engine) {
            const detailed = engine.executeActionResult(actionId);
            reply(detailed.success);
            return;
          }
          const result: unknown = voyage.executeAction(actionId);
          if (result === false) {
            reply(false, "action failed");
            return;
          }
          if (result !== null && typeof result === "object") {
            const r = result as { isMenu?: unknown; success?: unknown };
            if (r.isMenu === true) {
              reply(true);
              return;
            }
            if (r.success === false) {
              reply(false, "action failed");
              return;
            }
          }
          reply(true);
          return;
        }
        case "explore":
          reply(engine ? engine.exploreNode() : voyage.exploreNode());
          return;
        case "desperateScavenge":
          reply(engine ? engine.desperateScavenge() : voyage.desperateScavenge());
          return;
      }
    } catch (err) {
      reply(false, err instanceof Error ? err.message : String(err));
    }
  }

  private handleStorageSet(id: string, reqId: number, key: string, value: unknown): void {
    const reply = (ok: boolean) => {
      const record = this.plugins.get(id);
      if (!record || (!record.active && !record.stopping)) return;
      const msg: HostMessage = { type: WORKER_MSG.storageResult, reqId, value: ok };
      record.worker.postMessage(msg);
    };
    const map = this.storage.get(id);
    if (!map || typeof key !== "string" || key.length === 0 || key.length > MAX_STORAGE_KEY) {
      reply(false);
      return;
    }
    let size: number;
    try {
      size = JSON.stringify(value)?.length ?? 0;
    } catch {
      reply(false);
      return;
    }
    if (size > MAX_STORAGE_BYTES) {
      this.deps.log(`[${id}] storage rejected: value too large`);
      reply(false);
      return;
    }
    const isNewKey = !map.has(key);
    if (isNewKey && map.size >= MAX_STORAGE_KEYS) {
      this.deps.log(`[${id}] storage rejected: too many keys`);
      reply(false);
      return;
    }
    let total = 0;
    try {
      for (const [k, v] of map) {
        if (k === key) continue;
        total += JSON.stringify(v)?.length ?? 0;
      }
    } catch {
      reply(false);
      return;
    }
    if (total + size > MAX_STORAGE_TOTAL_BYTES) {
      this.deps.log(`[${id}] storage rejected: total too large`);
      reply(false);
      return;
    }
    if (this.storageBytes({ id, key }) + size > MAX_STORAGE_ALL_BYTES) {
      this.deps.log(`[${id}] storage rejected: app storage budget exhausted`);
      reply(false);
      return;
    }
    map.set(key, clone(value));
    reply(true);
  }
}

// Re-exported so callers can distinguish bad manifests without deep imports.
export { ManifestError };
export type { PluginManifest };
