// Mounts bundled plugins through their real lifecycle with a mock host API, the
// way tests/rift-salvager.test.ts does. Plugin actions and nodes are registered
// into the same registry the voyage uses, so plugin rewards affect balance runs.
import type { PluginLifecycle } from "../../src/game/workerProtocol";
import type { GameAction, NodeDefinition, SaveState } from "../../src/game/types";
import type { Registry } from "../../src/game/registry";
import corvusTutorial from "../../packages/corvus-tutorial/main";
import fieldRepair from "../../packages/field-repair/main";
import glassCourier from "../../packages/glass-courier/main";
import railKeeper from "../../packages/rail-keeper/main";
import riftSalvager from "../../packages/rift-salvager/main";
import type { HarnessBus } from "./bus";

export type PluginId =
  | "rift-salvager"
  | "field-repair"
  | "corvus-tutorial"
  | "rail-keeper"
  | "glass-courier";

const PLUGIN_SOURCES: Record<PluginId, PluginLifecycle> = {
  "rift-salvager": riftSalvager,
  "field-repair": fieldRepair,
  "corvus-tutorial": corvusTutorial,
  "rail-keeper": railKeeper,
  "glass-courier": glassCourier,
};

export interface PluginMountDeps {
  registry: Registry;
  bus: HarnessBus;
  /** Live voyage snapshot, the same shape plugins receive in the real host. */
  state: () => SaveState;
  /** Host-side grant handling; resolves ok after the mutation is applied. */
  grant: (op: unknown) => Promise<{ ok: boolean; reason?: string }>;
  /** Plugin id -> resolved namespaced id, e.g. "rift-salvager:salvage_melt". */
  onAction?: (pluginId: string, localId: string, resolvedId: string) => void;
  onNode?: (pluginId: string, localId: string, resolvedId: string) => void;
  log?: (message: string) => void;
}

interface RegisteredActionLike {
  id: string;
  consumes?: { amount?: unknown }[];
  produces?: { amount?: unknown }[];
  failConsumes?: { amount?: unknown }[];
  [key: string]: unknown;
}

interface RegisteredNodeLike {
  id: string;
  actions?: string[];
  [key: string]: unknown;
}

// The host registers plugin actions with function amounts (host.ts parseActionDef);
// plugin sources declare plain numbers, so mirror that conversion here.
function toFunctionAmounts(rules: unknown): unknown {
  if (!Array.isArray(rules)) return rules;
  return rules.map((rule: { amount?: unknown }) => ({
    ...rule,
    amount: typeof rule.amount === "number" ? () => rule.amount : rule.amount,
  }));
}

/** Mount one bundled plugin and register what it declares. */
export function mountPlugin(pluginId: PluginId, deps: PluginMountDeps): void {
  const storage = new Map<string, unknown>();
  let action: RegisteredActionLike | undefined;
  let node: RegisteredNodeLike | undefined;

  const api = {
    on: (event: string, handler: (payload: unknown) => unknown) => deps.bus.on(event, handler),
    registerAction: (def: RegisteredActionLike) => {
      action = def;
    },
    registerNode: (def: RegisteredNodeLike) => {
      node = def;
    },
    registerStoryline: () => {},
    registerCutscene: () => {},
    grant: (op: unknown) => deps.grant(op),
    state: () => deps.state(),
    log: (message: unknown) => deps.log?.(String(message)),
    storage: {
      get: (key: string) => Promise.resolve(storage.get(key)),
      set: (key: string, value: unknown) => {
        storage.set(key, value);
        return Promise.resolve(true);
      },
    },
  };

  PLUGIN_SOURCES[pluginId].mount(api as unknown as Parameters<PluginLifecycle["mount"]>[0]);

  if (action) {
    const resolvedId = `${pluginId}:${action.id}`;
    const produces = toFunctionAmounts(action.produces) as GameAction["produces"];
    const failConsumes = toFunctionAmounts(action.failConsumes) as GameAction["failConsumes"];
    deps.registry.registerAction(resolvedId, {
      ...(action as unknown as GameAction),
      consumes: toFunctionAmounts(action.consumes) as GameAction["consumes"],
      ...(produces === undefined ? {} : { produces }),
      ...(failConsumes === undefined ? {} : { failConsumes }),
    });
    deps.onAction?.(pluginId, action.id, resolvedId);
  }
  if (node) {
    const resolvedId = `${pluginId}:${node.id}`;
    deps.registry.registerNode(resolvedId, {
      ...(node as unknown as NodeDefinition),
      id: resolvedId,
      actions: (node.actions ?? []).map((actionId) => `${pluginId}:${actionId}`),
    });
    deps.onNode?.(pluginId, node.id, resolvedId);
  }
}
