// Mounts bundled plugins through their real lifecycle with a mock host API, the
// way tests/rift-salvager.test.ts does. Plugin actions and nodes are registered
// into the same registry the voyage uses, so plugin rewards affect balance runs.
import type {
  DeclaredAction,
  DeclaredActionRule,
  PluginApi,
  PluginLifecycle,
  RegisteredNode,
} from "../../src/game/workerProtocol";
import type { ActionRule, GameAction, NodeDefinition, SaveState } from "../../src/game/types";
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

// The host registers plugin actions with function amounts (host.ts parseActionDef);
// plugin sources declare plain numbers, so mirror that conversion here.
function toActionRules(rules: DeclaredActionRule[] = []): ActionRule[] {
  return rules.map((rule) => ({
    res: rule.res,
    amount: () => rule.amount,
  }));
}

/** Normalize a declared action into the registry shape, as host.ts parseActionDef does. */
function toGameAction(action: DeclaredAction): GameAction {
  return {
    label: action.label,
    requires: action.requires ?? {},
    consumes: toActionRules(action.consumes),
    ...(action.produces === undefined ? {} : { produces: toActionRules(action.produces) }),
    ...(action.failConsumes === undefined
      ? {}
      : { failConsumes: toActionRules(action.failConsumes) }),
    ...(action.logSuccess === undefined ? {} : { logSuccess: action.logSuccess }),
    ...(action.logFail === undefined ? {} : { logFail: action.logFail }),
    ...(action.isMenu === undefined ? {} : { isMenu: action.isMenu }),
    ...(action.menuTarget === undefined ? {} : { menuTarget: action.menuTarget }),
    ...(action.uiClass === undefined ? {} : { uiClass: action.uiClass }),
  };
}

/** Mount one bundled plugin and register what it declares. */
export function mountPlugin(pluginId: PluginId, deps: PluginMountDeps): void {
  const storage = new Map<string, unknown>();
  let action: DeclaredAction | undefined;
  let node: RegisteredNode | undefined;

  const api: PluginApi = {
    on: (event, handler) => deps.bus.on(event, handler),
    registerAction: (def) => {
      action = def;
    },
    registerNode: (def) => {
      node = def;
    },
    registerStoryline: () => {},
    registerCutscene: () => {},
    registerMission: () => {},
    grant: (op) => deps.grant(op),
    state: () => deps.state(),
    log: (message) => deps.log?.(String(message)),
    storage: {
      get: (key) => Promise.resolve(storage.get(key)),
      set: (key, value) => {
        storage.set(key, value);
        return Promise.resolve(true);
      },
    },
  };

  PLUGIN_SOURCES[pluginId].mount(api);

  if (action) {
    const resolvedId = `${pluginId}:${action.id}`;
    deps.registry.registerAction(resolvedId, toGameAction(action));
    deps.onAction?.(pluginId, action.id, resolvedId);
  }
  if (node) {
    const resolvedId = `${pluginId}:${node.id}`;
    const actions = Array.isArray(node.actions)
      ? node.actions.filter((actionId): actionId is string => typeof actionId === "string")
      : [];
    deps.registry.registerNode(resolvedId, {
      // RegisteredNode is validated but keeps plugin-specific fields behind an
      // index signature, so this boundary needs one assertion to NodeDefinition.
      ...(node as unknown as NodeDefinition),
      id: resolvedId,
      actions: actions.map((actionId) => `${pluginId}:${actionId}`),
    });
    deps.onNode?.(pluginId, node.id, resolvedId);
  }
}
