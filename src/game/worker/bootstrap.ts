// Typed worker-side bridge for plugin code. scripts/build-worker-bootstrap.mjs
// compiles this entry to the source text the host prepends to every plugin.
import { API_CALL_PHASE, WORKER_MSG } from "../workerProtocol";
import type {
  GrantOp,
  HostMessage,
  PluginApi,
  PluginLifecycle,
  StateSnapshot,
  WorkerMessage,
} from "../workerProtocol";

type EventMessage = Extract<HostMessage, { type: "event" }>;
type ResultMessage = Extract<HostMessage, { type: "grant-result" | "storage-result" }>;
type RequestMessage =
  | { type: "grant"; op: GrantOp }
  | { type: "storage-get"; key: string }
  | { type: "storage-set"; key: string; value: unknown };

interface RuntimeBridge {
  api: PluginApi;
  start(plugin: PluginLifecycle | undefined): void;
}

interface WorkerGlobal {
  postMessage(message: unknown): void;
  close?: () => void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onunhandledrejection: ((event: PromiseRejectionEvent) => void) | null;
  __runtime?: RuntimeBridge;
  [name: string]: unknown;
}

const scope = self as unknown as WorkerGlobal;

const pending = new Map<number, (message: ResultMessage) => void>();
let reqId = 0;
let snapshot: StateSnapshot | null = null;
let permissions: string[] = [];
let resolveInit: () => void = () => {};
const initialized = new Promise<void>((resolve) => {
  resolveInit = resolve;
});
let mounted = false;
let mountAttempted = false;
let shutdownRequested = false;
let shutdownStarted = false;
let startCalled = false;
let mountPromise: Promise<void> = Promise.resolve();
let plugin: PluginLifecycle | null = null;
const queuedEvents: EventMessage[] = [];

const NET_GLOBALS = ["fetch", "WebSocket", "XMLHttpRequest", "EventSource"] as const;
/** Flipped only by the host's init message, after the plugin entry has already evaluated. */
let netAllowed = false;

/**
 * Wrap one network global so the permission is checked at call time, not at
 * capture time. Statics are copied onto the wrapper; the real constructor is
 * never reachable through the wrapper's prototype chain.
 */
function guardNet(name: string, real: unknown): unknown {
  if (typeof real !== "function") return real;
  const skip = new Set(["prototype", "name", "length", "caller", "arguments"]);
  function guarded(this: unknown, ...args: unknown[]): unknown {
    if (!netAllowed) throw new Error(`${name} blocked: missing net:fetch permission`);
    if (new.target) return Reflect.construct(real as never, args);
    return Reflect.apply(real as never, this ?? scope, args);
  }
  for (const key of Object.getOwnPropertyNames(real)) {
    if (skip.has(key)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(real, key);
    if (descriptor) Object.defineProperty(guarded, key, descriptor);
  }
  return guarded;
}

/**
 * Install the network guard before the plugin entry evaluates. The real global
 * stays behind the proxy, so top-level plugin code can capture it safely: a
 * call still fails until init grants the permission.
 */
function installNetGuard(): void {
  for (const name of NET_GLOBALS) {
    const real = scope[name];
    if (real === undefined) continue;
    const guarded = guardNet(name, real);
    try {
      Object.defineProperty(scope, name, {
        configurable: false,
        enumerable: true,
        get: () => guarded,
      });
    } catch {
      // Fail closed: a plugin must never run with an unguarded network global.
      throw new Error(`cannot guard network global: ${name}`);
    }
  }
}

function applySandbox(): void {
  netAllowed = permissions.includes("net:fetch") || permissions.includes("*");
}

installNetGuard();

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

function post(message: WorkerMessage): void {
  scope.postMessage(message);
}

function trace(
  method: string,
  args: unknown,
  phase: (typeof API_CALL_PHASE)[keyof typeof API_CALL_PHASE] = API_CALL_PHASE.call,
): void {
  let safeArgs = args;
  try {
    safeArgs = clone(args);
  } catch {
    safeArgs = "[unserializable arguments]";
  }
  post({ type: WORKER_MSG.apiCall, method, args: safeArgs, phase });
}

function call(message: RequestMessage): Promise<ResultMessage> {
  return new Promise((resolve) => {
    const id = ++reqId;
    pending.set(id, resolve);
    post({ ...message, reqId: id } as WorkerMessage);
  });
}

function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) frozen(child);
  }
  return value;
}

const listeners = new Map<string, Array<(payload: unknown) => unknown>>();
/** Events run in arrival order: a handler's awaits must finish before the next event starts. */
let eventChain: Promise<void> = Promise.resolve();

function runEvent(message: EventMessage): Promise<void> {
  // Apply the snapshot when this event actually runs, not when it was queued.
  if (message.snapshot) snapshot = message.snapshot;
  const runs = (listeners.get(message.event) ?? []).map((fn) =>
    Promise.resolve()
      .then(() => {
        try {
          trace(`event:${message.event}`, message.payload, API_CALL_PHASE.event);
        } catch {
          // Tracing must never break a handler.
        }
        return fn(message.payload);
      })
      .catch((err: unknown) => {
        post({
          type: WORKER_MSG.log,
          msg: `handler error: ${err instanceof Error ? err.message : String(err)}`,
        });
      }),
  );
  return Promise.allSettled(runs).then(() => {
    post({ type: WORKER_MSG.eventSettled, event: message.event });
  });
}

function dispatchEvent(message: EventMessage): void {
  eventChain = eventChain.then(() => runEvent(message)).catch(() => {});
}

function start(next: PluginLifecycle | undefined): void {
  if (startCalled) return;
  startCalled = true;
  plugin = next ?? null;
  mountPromise = (async () => {
    await initialized;
    if (shutdownRequested) return;
    if (
      !next ||
      typeof next !== "object" ||
      typeof next.mount !== "function" ||
      typeof next.unmount !== "function"
    ) {
      throw new Error("entry must define plugin.mount(api) and plugin.unmount()");
    }
    mountAttempted = true;
    await next.mount(api);
    mounted = true;
    scope.postMessage({ type: WORKER_MSG.ready });
    for (const event of queuedEvents.splice(0)) dispatchEvent(event);
  })().catch((err: unknown) => {
    scope.postMessage({
      type: WORKER_MSG.fatal,
      message: err instanceof Error ? err.message : String(err),
    });
  });
}

async function shutdownPlugin(): Promise<void> {
  if (shutdownStarted) return;
  shutdownStarted = true;
  shutdownRequested = true;
  try {
    await mountPromise;
    if (mountAttempted && plugin) await plugin.unmount();
    scope.postMessage({ type: WORKER_MSG.unmounted });
  } catch (err) {
    scope.postMessage({
      type: WORKER_MSG.unmountError,
      message: err instanceof Error ? err.message : String(err),
    });
  } finally {
    if (typeof scope.close === "function") scope.close();
  }
}

scope.onerror = (event) => {
  post({ type: WORKER_MSG.fatal, message: event.message || "worker error" });
};
scope.onunhandledrejection = (event) => {
  const reason = event.reason as { message?: string } | undefined;
  post({ type: WORKER_MSG.fatal, message: reason?.message || "unhandled rejection" });
};
scope.onmessage = (event: MessageEvent) => {
  const message = event.data as HostMessage;
  if (!message || typeof message.type !== "string") return;
  switch (message.type) {
    case WORKER_MSG.init:
      snapshot = message.snapshot ?? null;
      permissions = Array.isArray(message.permissions) ? message.permissions : [];
      applySandbox();
      resolveInit();
      break;
    case WORKER_MSG.event:
      if (shutdownRequested) return;
      if (mounted) dispatchEvent(message);
      else queuedEvents.push(message);
      break;
    case WORKER_MSG.grantResult:
    case WORKER_MSG.storageResult: {
      const resolve = pending.get(message.reqId);
      if (resolve) {
        pending.delete(message.reqId);
        resolve(message);
      }
      break;
    }
    case WORKER_MSG.shutdown:
      void shutdownPlugin();
      break;
  }
};
try {
  Object.defineProperty(scope, "onmessage", {
    value: scope.onmessage,
    writable: false,
    configurable: false,
  });
} catch {
  // Non-configurable globals keep their original descriptor.
}
try {
  Object.defineProperty(scope, "onerror", {
    value: scope.onerror,
    writable: false,
    configurable: false,
  });
} catch {
  // Non-configurable globals keep their original descriptor.
}
try {
  Object.defineProperty(scope, "onunhandledrejection", {
    value: scope.onunhandledrejection,
    writable: false,
    configurable: false,
  });
} catch {
  // Non-configurable globals keep their original descriptor.
}

const storage: PluginApi["storage"] = Object.freeze({
  get(key: string): Promise<unknown> {
    const normalized = String(key);
    trace("storage.get", { key: normalized });
    return call({ type: WORKER_MSG.storageGet, key: normalized }).then((result) => {
      const message = result as Extract<HostMessage, { type: "storage-result" }>;
      const value = message.value === undefined ? undefined : clone(message.value);
      trace("storage.get", { key: normalized, value }, API_CALL_PHASE.result);
      return value;
    });
  },
  set(key: string, value: unknown): Promise<boolean> {
    const normalized = String(key);
    const cloned = clone(value);
    trace("storage.set", { key: normalized, value: cloned });
    return call({ type: WORKER_MSG.storageSet, key: normalized, value: cloned }).then((result) => {
      const message = result as Extract<HostMessage, { type: "storage-result" }>;
      const ok = !!message.value;
      trace("storage.set", { key: normalized, ok }, API_CALL_PHASE.result);
      return ok;
    });
  },
});

const api: PluginApi = {
  on(event, fn) {
    trace("on", { event, callback: typeof fn });
    if (typeof fn !== "function" || typeof event !== "string") return;
    const list = listeners.get(event) ?? [];
    list.push(fn);
    listeners.set(event, list);
  },
  registerAction(def) {
    trace("registerAction", def);
    post({ type: WORKER_MSG.registerAction, def });
  },
  registerNode(def) {
    trace("registerNode", def);
    post({ type: WORKER_MSG.registerNode, def });
  },
  registerStoryline(def) {
    trace("registerStoryline", def);
    post({ type: WORKER_MSG.registerStoryline, def });
  },
  registerCutscene(def) {
    trace("registerCutscene", def);
    post({ type: WORKER_MSG.registerCutscene, def });
  },
  registerMission(def) {
    trace("registerMission", def);
    post({ type: WORKER_MSG.registerMission, def });
  },
  grant(op) {
    trace("grant", op);
    return call({ type: WORKER_MSG.grant, op }).then((result) => {
      const message = result as Extract<HostMessage, { type: "grant-result" }>;
      const outcome = {
        ok: !!message.ok,
        ...(message.reason === undefined ? {} : { reason: message.reason }),
      };
      trace("grant", outcome, API_CALL_PHASE.result);
      return outcome;
    });
  },
  state() {
    trace("state", undefined);
    const state = frozen(clone(snapshot));
    trace("state", state, API_CALL_PHASE.result);
    return state as Readonly<StateSnapshot>;
  },
  log(msg) {
    trace("log", msg);
    post({ type: WORKER_MSG.log, msg: String(msg) });
  },
  storage,
};

scope.__runtime = Object.freeze({ api: Object.freeze(api), start });
