// Plugin membership workflow: verify, onboard, disable. The render surfaces
// (settings panel, cargo bay, scanner) stay in panels.ts and consume this.
import { fetchVerifiedPluginZip, isEntryCompatible } from "../game/pluginRegistry";
import type { PluginRegistry, PluginRegistryEntry } from "../game/pluginRegistry";
import { pluginSettings } from "../game/pluginSettings";
import type { PluginSettings } from "../game/pluginSettings";
import { TUTORIAL_PLUGIN_ID } from "../game/tutorial";

/** Narrow surface the workflow needs from the host. */
export interface PluginMounter {
  isPluginActive(id: string): boolean;
  waitUntilReady(id: string): Promise<void>;
  loadZip(bytes: ArrayBuffer): Promise<unknown>;
  disable(id: string, reason: string): void;
  waitUntilStopped(id: string): Promise<void>;
}

export interface PanelsHooks {
  onLog: (msg: string) => void;
  /** True while a voyage is active: plugin membership is fixed for the run. */
  isLocked?: () => boolean;
}

/** Verified zip bytes shared by every surface, so onboarding never re-downloads. */
const verifiedZips = new Map<string, ArrayBuffer>();

export function readEnabled(): string[] {
  // The tutorial plugin mounts only for standalone tutorial sessions; legacy
  // persisted membership must never leak it into ordinary voyages.
  return pluginSettings.enabled.filter((id) => id !== TUTORIAL_PLUGIN_ID);
}

/** Mutations go through the one owner. */
function writeEnabled(ids: string[]): void {
  void pluginSettings.setAll(ids);
}

function failureMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** Shared state for every place that can toggle a plugin. */
export interface PluginWorkflowDeps {
  mounter: PluginMounter;
  hooks: PanelsHooks;
  registryUrl: string;
  settings: PluginSettings;
  setError: (msg: string) => void;
  onChanged: () => void;
}

export function statusOf(ops: PluginWorkflowDeps, entry: PluginRegistryEntry): string {
  const lifecycle = ops.settings.lifecycleOf(entry.id);
  if (lifecycle === "failed") return "failed";
  if (!isEntryCompatible(entry)) return "incompatible";
  if (lifecycle === "ready" || lifecycle === "verified" || lifecycle === "enabled") {
    return "verified";
  }
  return "unverified";
}

export function isOn(ops: PluginWorkflowDeps, entry: PluginRegistryEntry): boolean {
  return ops.settings.isEnabled(entry.id) && ops.mounter.isPluginActive(entry.id);
}

async function enableEntry(ops: PluginWorkflowDeps, entry: PluginRegistryEntry): Promise<void> {
  if (!(await verifyEntry(ops, entry))) return;
  await onboardEntry(ops, entry);
}

/** In-flight per plugin id: a double click joins the same operation. */
const verifying = new Map<string, Promise<boolean>>();
const onboarding = new Map<string, Promise<void>>();

/** Download and check hash + manifest. Nothing is mounted yet. */
export function verifyEntry(ops: PluginWorkflowDeps, entry: PluginRegistryEntry): Promise<boolean> {
  const running = verifying.get(entry.id);
  if (running) return running;
  const run = (async (): Promise<boolean> => {
    ops.settings.markVerifying(entry.id);
    try {
      if (!isEntryCompatible(entry)) throw new Error(`plugin ${entry.id} is incompatible`);
      const bytes =
        verifiedZips.get(entry.id) ?? (await fetchVerifiedPluginZip(entry, ops.registryUrl));
      verifiedZips.set(entry.id, bytes);
      ops.settings.markVerified(entry.id);
      ops.setError("");
      ops.hooks.onLog(`Plugin verified: ${entry.id}`);
      ops.onChanged();
      return true;
    } catch (err) {
      const msg = failureMessage(err);
      ops.settings.markFailed(entry.id, msg);
      ops.setError(msg);
      ops.hooks.onLog(`Plugin verification failed: ${entry.id}: ${msg}`);
      ops.onChanged();
      return false;
    }
  })();
  verifying.set(entry.id, run);
  const clear = (): void => {
    if (verifying.get(entry.id) === run) verifying.delete(entry.id);
  };
  void run.then(clear, clear);
  return run;
}

/** Mount an already-verified crate and remember it as enabled. */
export function onboardEntry(ops: PluginWorkflowDeps, entry: PluginRegistryEntry): Promise<void> {
  const running = onboarding.get(entry.id);
  if (running) return running;
  const run = (async (): Promise<void> => {
    // Already running (boot race, or enabled outside this screen): just agree with it.
    if (ops.mounter.isPluginActive(entry.id)) {
      await ops.settings.enable(entry.id);
      ops.onChanged();
      return;
    }
    const bytes = verifiedZips.get(entry.id);
    if (!bytes) {
      ops.setError("Verify the crate before onboarding it.");
      return;
    }
    try {
      await ops.mounter.waitUntilStopped(entry.id);
      await ops.mounter.loadZip(bytes);
      await ops.settings.enable(entry.id);
      ops.setError("");
      ops.hooks.onLog(`Plugin enabled: ${entry.id}`);
    } catch (err) {
      // Keep the id persisted: a failed mount must not silently unsave a plugin.
      const msg = failureMessage(err);
      ops.settings.markFailed(entry.id, msg);
      ops.setError(msg);
      ops.hooks.onLog(`Plugin enable failed: ${entry.id}: ${msg}`);
    }
    ops.onChanged();
  })();
  onboarding.set(entry.id, run);
  const clear = (): void => {
    if (onboarding.get(entry.id) === run) onboarding.delete(entry.id);
  };
  void run.then(clear, clear);
  return run;
}

export function disableEntry(ops: PluginWorkflowDeps, entry: PluginRegistryEntry): void {
  ops.mounter.disable(entry.id, "user-disabled");
  void ops.settings.disable(entry.id);
  ops.setError("");
  ops.onChanged();
  ops.hooks.onLog(`Plugin disabled: ${entry.id}`);
}

/** First run enables compatible defaults; later runs use stored ids. Rejections stay disabled. */
export async function loadRegistryPlugins(
  mounter: PluginMounter,
  hooks: PanelsHooks,
  registry: PluginRegistry,
  registryUrl: string,
): Promise<string[]> {
  const enabled = readEnabled();
  const firstRun = !pluginSettings.hasStoredList();
  const targets = firstRun
    ? registry.plugins.filter((entry) => entry.defaultEnabled && isEntryCompatible(entry))
    : registry.plugins.filter((entry) => enabled.includes(entry.id));
  const results = await Promise.allSettled(
    targets.map(async (entry) => {
      if (mounter.isPluginActive(entry.id)) {
        await mounter.waitUntilReady(entry.id);
        return entry.id;
      }
      await mounter.loadZip(await fetchVerifiedPluginZip(entry, registryUrl));
      return entry.id;
    }),
  );
  const loaded: string[] = [];
  results.forEach((result, i) => {
    const entry = targets[i];
    if (result.status === "fulfilled") {
      loaded.push(result.value);
    } else {
      hooks.onLog(`registry plugin failed: ${entry?.id ?? "?"}: ${failureMessage(result.reason)}`);
    }
  });
  // Boot is a mount too: record every plugin that is actually running, so the
  // panel does not read a live plugin as merely "enabled".
  for (const id of loaded) pluginSettings.markMounted(id);
  // Commit the first-run list only when every default actually loaded: a
  // transient failure must be retried on the next boot, not silently skipped.
  const allLoaded = results.every((result) => result.status === "fulfilled");
  if (firstRun && registry.plugins.length > 0 && allLoaded) {
    writeEnabled([...new Set([...enabled, ...loaded])]);
  }
  return loaded;
}

/**
 * Make the mounted plugin set match `ids` exactly. A resumed voyage carries its
 * own plugin list, so Continue reconciles to the save instead of the last screen.
 */
export async function applyEnabledPlugins(
  mounter: PluginMounter,
  hooks: PanelsHooks,
  registry: PluginRegistry,
  registryUrl: string,
  ids: string[],
): Promise<void> {
  const wanted = new Set(ids);
  const ops: PluginWorkflowDeps = {
    mounter,
    hooks,
    registryUrl,
    settings: pluginSettings,
    setError: () => {},
    onChanged: () => {},
  };
  for (const entry of registry.plugins) {
    if (wanted.has(entry.id) && !mounter.isPluginActive(entry.id)) await enableEntry(ops, entry);
    else if (!wanted.has(entry.id) && mounter.isPluginActive(entry.id)) disableEntry(ops, entry);
  }
  writeEnabled([...wanted]);
}
