// Worker <-> host wire protocol. Runtime constants here are self-contained so
// the in-blob worker bundle stays independent of the game modules. Host-side
// payload types derive from the core types with type-only imports, which the
// bundler erases; never import runtime values from the game into this file.

import type {
  DeepReadonly,
  GameAction,
  MissionDefinition,
  NumericResource,
  NodeDefinition,
  SaveState,
} from "./types";
import type { ActionQuote, QuoteSettlement } from "./actionQuote";

export const HOST_API_VERSION = 6;
export const MIN_SUPPORTED_API_VERSION = 6;

/**
 * Wire message types, both directions. Single source: the host switches on
 * these and the in-blob worker bootstrap interpolates them, so the two
 * sides cannot drift.
 */
export const WORKER_MSG = {
  // worker -> host
  ready: "ready",
  unmounted: "unmounted",
  unmountError: "unmount-error",
  fatal: "fatal",
  apiCall: "api-call",
  log: "log",
  registerAction: "register-action",
  registerNode: "register-node",
  registerStoryline: "register-storyline",
  registerCutscene: "register-cutscene",
  registerMission: "register-mission",
  grant: "grant",
  storageGet: "storage-get",
  storageSet: "storage-set",
  eventSettled: "event-settled",
  // host -> worker
  init: "init",
  event: "event",
  grantResult: "grant-result",
  storageResult: "storage-result",
  shutdown: "shutdown",
} as const;

/** api-call trace phases. */
export const API_CALL_PHASE = {
  call: "call",
  result: "result",
  event: "event",
} as const;

/** Frozen game-state snapshot (SaveState shape, JSON-only). */
export type StateSnapshot = Pick<
  SaveState,
  | "phase"
  | "jumpCount"
  | "dimId"
  | "dimName"
  | "hull"
  | "fuel"
  | "flux"
  | "rep"
  | "energy"
  | "engineTier"
  | "weaponTier"
  | "modules"
  | "carriages"
  | "isSurveyed"
  | "seenCutscenes"
>;

/** Events a plugin may subscribe to besides the phase-scoped `onEnter:${phase}`. */
export const PLUGIN_EVENT_NAMES = [
  "beforeAction",
  "afterAction",
  "afterJump",
  "afterMission",
  "afterMissionComplete",
  "onDeath",
  "onSave",
] as const;

export type PluginEventName = "onEnter" | `onEnter:${string}` | (typeof PLUGIN_EVENT_NAMES)[number];

/** Mutation requests a plugin may make through api.grant(). Closed set. */
export type GrantOp =
  | { kind: "adjustResource"; resource: string; amount: number }
  | { kind: "executeAction"; actionId: string }
  | { kind: "explore" }
  | { kind: "desperateScavenge" };

/**
 * Action rule as a plugin declares it (worker side): plain numbers, so the
 * definition stays JSON-serializable. The host converts each amount into the
 * function form (ActionRule in the core game types) when it normalizes.
 */
export interface DeclaredActionRule {
  res: NumericResource;
  amount: number;
}

/**
 * Action as a plugin declares it (worker side). Amounts are plain numbers and
 * only the documented fields are typed; plugin-specific extras stay allowed
 * through the index signature. The host validates this and normalizes it into
 * RegisteredAction before it reaches the registry.
 */
export interface DeclaredAction {
  id: string;
  label: string;
  consumes?: DeclaredActionRule[];
  produces?: DeclaredActionRule[];
  failConsumes?: DeclaredActionRule[];
  requires?: Record<string, number | string>;
  logSuccess?: string;
  logFail?: string;
  isMenu?: boolean;
  menuTarget?: string;
  uiClass?: string;
  [key: string]: unknown;
}

/**
 * Action as the host registers it (host side): validated and normalized by
 * pluginDefs.ts parseActionDef, with function amounts. Plugins declare
 * DeclaredAction; consumers of the registry see this shape.
 */
export type RegisteredAction = GameAction & { id: string };

export interface RegisteredNode {
  id: string;
  label: string;
  desc?: string;
  [key: string]: unknown;
}

export interface RegisteredStoryline {
  id: string;
  [key: string]: unknown;
}

export interface RegisteredCutscene {
  id: string;
  beats: { text: string; choiceA: string; choiceB: string }[];
  logSummary?: string;
}

/**
 * A mission is a fixed route of node ids offered on the Mission Hub board.
 * Steps are used verbatim: base nodes as "hunt", plugin nodes fully qualified
 * as "my-plugin:my-node". The host namespaces only the mission id itself.
 */
export interface RegisteredMission {
  id: string;
  label: string;
  desc?: string;
  repReq?: number;
  steps: string[];
  rewardFlux?: number;
  rewardRep?: number;
  once?: boolean;
  requiresCarriages?: string[];
  [key: string]: unknown;
}

/** Worker-facing plugin API (implemented by the in-blob bridge). */
export interface PluginApi {
  on(event: PluginEventName, fn: (payload: unknown) => void): void;
  registerAction(def: DeclaredAction): void;
  registerNode(def: RegisteredNode): void;
  registerStoryline(def: RegisteredStoryline): void;
  registerCutscene(def: RegisteredCutscene): void;
  registerMission(def: RegisteredMission): void;
  grant(op: GrantOp): Promise<{ ok: boolean; reason?: string }>;
  /** Frozen snapshot of the latest known state (cached from host pushes). */
  state(): Readonly<StateSnapshot>;
  log(msg: unknown): void;
  storage: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<boolean>;
  };
}

export interface PluginLifecycle {
  mount(api: PluginApi): void | Promise<void>;
  unmount(): void | Promise<void>;
}

// ---- Messages (worker -> host) --------------------------------------------

export type WorkerMessage =
  | { type: "ready" }
  | { type: "unmounted" }
  | { type: "unmount-error"; message: string }
  | { type: "fatal"; message: string }
  | { type: "api-call"; method: string; args?: unknown; phase?: "call" | "result" | "event" }
  | { type: "log"; msg: string }
  | { type: "register-action"; def: DeclaredAction }
  | { type: "register-node"; def: RegisteredNode }
  | { type: "register-storyline"; def: RegisteredStoryline }
  | { type: "register-cutscene"; def: RegisteredCutscene }
  | { type: "register-mission"; def: RegisteredMission }
  | { type: "grant"; reqId: number; op: GrantOp }
  | { type: "storage-get"; reqId: number; key: string }
  | { type: "storage-set"; reqId: number; key: string; value: unknown }
  | { type: "event-settled"; event: string };

// ---- Messages (host -> worker) --------------------------------------------

export type HostMessage =
  | { type: "init"; pluginId: string; permissions: string[]; snapshot: StateSnapshot }
  | { type: "event"; event: PluginEventName; payload: unknown; snapshot: StateSnapshot }
  | { type: "grant-result"; reqId: number; ok: boolean; reason?: string }
  | { type: "storage-result"; reqId: number; value: unknown }
  | { type: "shutdown" };

/**
 * Execution environment for one assembled plugin worker source. A Worker
 * today; a sandboxed iframe can implement the same surface later.
 */
export interface PluginRuntime {
  postMessage(message: HostMessage): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

// ---- Host-side injected deps ----------------------------------------------

/**
 * Why the host stopped a plugin. `disabled` is the intentional stop; every
 * other outcome is a failure the host detected on its own.
 */
export type PluginStopOutcome =
  | "disabled"
  | "worker-error"
  | "mount-timeout"
  | "shutdown-timeout"
  | "unmount-error";

/** Stop notification: named outcome plus a human-readable detail. */
export interface PluginStopReason {
  outcome: PluginStopOutcome;
  detail: string;
}

/**
 * Narrow host surface the plugin session drives: mount and unmount only.
 * Workers and plugin storage stay inside PluginHost.
 */
export interface PluginExecutor {
  isPluginActive(id: string): boolean;
  waitUntilReady(id: string): Promise<void>;
  loadZip(bytes: ArrayBuffer): Promise<{ id: string }>;
  disable(id: string, reason: string): void;
  waitUntilStopped(id: string): Promise<void>;
  /** Optional: lets the session see mounts the registry no longer lists. */
  listPlugins?(): Array<{ id: string; active: boolean }>;
}

/** Minimal Voyage surface the host needs (structural; matches Voyage). */
export interface VoyageLike {
  getSnapshot(): StateSnapshot;
  /** Resolve an action into a quote without mutating state. */
  getQuote(actionId: string): ActionQuote;
  /** Apply a quote's numbers; returns the settlement outcome. */
  executeQuote(quote: ActionQuote): QuoteSettlement;
  exploreNode(): boolean;
  desperateScavenge(): boolean;
  /** Apply a validated numeric resource delta. */
  adjustResource(resource: NumericResource, amount: number): void;
}

export interface RegistryLike {
  registerAction(pluginId: string, def: RegisteredAction): void;
  registerNode(pluginId: string, def: NodeDefinition): void;
  registerCutscene(pluginId: string, def: RegisteredCutscene): void;
  registerMission?(pluginId: string, def: MissionDefinition): void;
  removePlugin(pluginId: string): void;
  /** Action lookup, used to resolve plugin executeAction grants. */
  getAction(id: string): DeepReadonly<GameAction> | undefined;
}

export interface StorylineRegistryLike {
  register(pluginId: string, def: unknown): void;
  removePlugin(pluginId: string): void;
}

export interface GameEventSource {
  on(event: string, cb: (payload: unknown) => void): void;
}

/** Engine surface grants may use, so plugin actions get full UI/survival handling. */
export interface EngineLike {
  executeQuote(quote: ActionQuote): { isMenu: boolean; success: boolean };
  exploreNode(): boolean;
  desperateScavenge(): boolean;
  notePluginMutation(): void;
}

export interface HostDeps {
  voyage: VoyageLike;
  registry: RegistryLike;
  /** Creates the execution environment for the assembled worker source. */
  createRuntime?: (source: string) => PluginRuntime;
  storylines?: StorylineRegistryLike;
  log: (msg: string) => void;
  events: GameEventSource;
  engine?: EngineLike;
  /** True once a voyage is under way: plugin cargo is sealed and cannot mount. */
  isLocked?: () => boolean;
  /** Phases where a plugin grant must be refused instead of mutating the game. */
  blockedGrantPhases: ReadonlySet<string>;
  /**
   * Called when the host stops a plugin. The outcome is classified by the
   * host; `detail` carries the failure message or the requested stop reason.
   */
  onChange?: (id: string, reason: PluginStopReason) => void;
}
