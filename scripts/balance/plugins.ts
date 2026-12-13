// Mounts bundled plugins through their real lifecycle with a mock host API, the
// way tests/rift-salvager.test.ts does. Plugin actions and nodes are registered
// into the same registry the voyage uses, so plugin rewards affect balance runs.
import type {
  GrantOp,
  PluginApi,
  PluginLifecycle,
  RegisteredMission,
} from "../../src/game/workerProtocol";
import { parseActionDef, parseMissionDef, parseNodeDef } from "../../src/game/pluginDefs";
import { pluginKey } from "../../src/game/pluginKey";
import type { Registry } from "../../src/game/registry";
import type { SaveState } from "../../src/game/types";
import corvusTutorial from "../../packages/corvus-tutorial/main";
import fieldRepair from "../../packages/field-repair/main";
import glassCourier from "../../packages/glass-courier/main";
import railKeeper from "../../packages/rail-keeper/main";
import riftSalvager from "../../packages/rift-salvager/main";
import type { HarnessBus } from "./bus";

export const PLUGIN_IDS = [
  "rift-salvager",
  "field-repair",
  "corvus-tutorial",
  "rail-keeper",
  "glass-courier",
] as const;

export type PluginId = (typeof PLUGIN_IDS)[number];

const PLUGIN_SOURCES: Record<PluginId, PluginLifecycle> = {
  "rift-salvager": riftSalvager,
  "field-repair": fieldRepair,
  "corvus-tutorial": corvusTutorial,
  "rail-keeper": railKeeper,
  "glass-courier": glassCourier,
};

interface PluginMountDeps {
  registry: Registry;
  bus: HarnessBus;
  /** Live voyage snapshot, the same shape plugins receive in the real host. */
  state: () => SaveState;
  /** Host-side grant handling; resolves ok after the mutation is applied. */
  grant: (op: GrantOp) => Promise<{ ok: boolean; reason?: string }>;
  /** Plugin id -> resolved namespaced id, e.g. "rift-salvager:salvage_melt". */
  onAction?: (pluginId: string, localId: string, resolvedId: string) => void;
  onNode?: (pluginId: string, localId: string, resolvedId: string) => void;
  log?: (message: string) => void;
}

/** Mount one bundled plugin and register what it declares. */
export function mountPlugin(pluginId: PluginId, deps: PluginMountDeps): void {
  const storage = new Map<string, unknown>();
  const actions: Parameters<PluginApi["registerAction"]>[0][] = [];
  const nodes: Parameters<PluginApi["registerNode"]>[0][] = [];
  const missions: RegisteredMission[] = [];

  const api: PluginApi = {
    on: (event, handler) => deps.bus.on(event, handler),
    registerAction: (def) => {
      actions.push(def);
    },
    registerNode: (def) => {
      nodes.push(def);
    },
    registerStoryline: () => {},
    registerCutscene: () => {},
    registerMission: (def) => {
      missions.push(def);
    },
    grant: (op) => {
      if (op.kind !== "executeAction") return deps.grant(op);
      const namespaced = pluginKey(pluginId, op.actionId);
      const actionId = deps.registry.getAction(namespaced) ? namespaced : op.actionId;
      return deps.grant({ ...op, actionId });
    },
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

  for (const declared of actions) {
    const action = parseActionDef(declared);
    if (!action) {
      deps.log?.(`[${pluginId}] rejected action: invalid definition`);
      continue;
    }
    const resolvedId = pluginKey(pluginId, action.id);
    deps.registry.registerAction(resolvedId, action);
    deps.onAction?.(pluginId, action.id, resolvedId);
  }
  for (const declared of nodes) {
    const node = parseNodeDef(declared);
    if (!node) {
      deps.log?.(`[${pluginId}] rejected node: invalid definition`);
      continue;
    }
    const resolvedId = pluginKey(pluginId, node.id);
    deps.registry.registerNode(resolvedId, {
      ...node,
      id: resolvedId,
      actions: node.actions.map((actionId) => pluginKey(pluginId, actionId)),
    });
    deps.onNode?.(pluginId, node.id, resolvedId);
  }
  for (const declared of missions) {
    const mission = parseMissionDef(declared);
    if (!mission) {
      deps.log?.(`[${pluginId}] rejected mission: invalid definition`);
      continue;
    }
    const resolvedId = pluginKey(pluginId, mission.id);
    deps.registry.registerMission(resolvedId, { ...mission, id: resolvedId });
  }
}
