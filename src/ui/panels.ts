// Plugins panel and departure crates: mounts into Settings and the departure screen.
// Registry is the sole plugin list.
import JSZip from "jszip";
import type { PluginHost } from "../game/host";
import { parseManifest } from "../game/manifest";
import type { PluginManifest } from "../game/manifest";
import type { PluginRegistry, PluginRegistryEntry } from "../game/pluginRegistry";
import { downloadVerifiedPlugin, isEntryCompatible } from "../game/pluginRegistry";

export const ENABLED_KEY = "rift.plugins.enabled";

function parseEnabled(): string[] {
  try {
    const raw = localStorage.getItem(ENABLED_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

export function readEnabled(): string[] {
  return parseEnabled();
}

export function writeEnabled(ids: string[]): void {
  try {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable (private mode) */
  }
}

function rawEnabledKey(): string | null {
  try {
    return localStorage.getItem(ENABLED_KEY);
  } catch {
    return null;
  }
}

export interface PanelsHooks {
  onLog: (msg: string) => void;
  /** True while a voyage is active: plugin membership is fixed for the run. */
  isLocked?: () => boolean;
}

function failureMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

async function readManifest(bytes: ArrayBuffer): Promise<PluginManifest> {
  const zip = await JSZip.loadAsync(bytes);
  const file = zip.file("manifest.json");
  if (!file) throw new Error("manifest.json missing from zip");
  return parseManifest(JSON.parse(await file.async("string")) as unknown);
}

/** Download + hash-verify, then require the zip manifest to match its registry entry. */
async function fetchVerifiedBytes(
  entry: PluginRegistryEntry,
  registryUrl: string,
): Promise<ArrayBuffer> {
  const { bytes } = await downloadVerifiedPlugin(entry, registryUrl);
  const manifest = await readManifest(bytes);
  if (manifest.id !== entry.id) throw new Error(`manifest id mismatch for ${entry.id}`);
  if (manifest.minApi !== entry.minApi) throw new Error(`manifest minApi mismatch for ${entry.id}`);
  const actual = [...manifest.permissions].sort().join(",");
  const expected = [...entry.permissions].sort().join(",");
  if (actual !== expected) throw new Error(`manifest permissions mismatch for ${entry.id}`);
  return bytes;
}

/** Shared state for every place that can toggle a plugin. */
interface PluginOps {
  host: PluginHost;
  hooks: PanelsHooks;
  registryUrl: string;
  verified: Set<string>;
  failed: Map<string, string>;
  setError: (msg: string) => void;
  onChanged: () => void;
}

function statusOf(ops: PluginOps, entry: PluginRegistryEntry): string {
  if (ops.failed.has(entry.id)) return "failed";
  if (!isEntryCompatible(entry)) return "incompatible";
  return ops.host.isPluginActive(entry.id) || ops.verified.has(entry.id)
    ? "verified"
    : "unverified";
}

function isOn(ops: PluginOps, entry: PluginRegistryEntry): boolean {
  return readEnabled().includes(entry.id) && ops.host.isPluginActive(entry.id);
}

async function enableEntry(ops: PluginOps, entry: PluginRegistryEntry): Promise<void> {
  try {
    if (!isEntryCompatible(entry)) throw new Error(`plugin ${entry.id} is incompatible`);
    await ops.host.waitUntilStopped(entry.id);
    const bytes = await fetchVerifiedBytes(entry, ops.registryUrl);
    await ops.host.loadZip(bytes);
    ops.verified.add(entry.id);
    ops.failed.delete(entry.id);
    writeEnabled([...new Set([...readEnabled(), entry.id])]);
    ops.setError("");
    ops.hooks.onLog(`Plugin enabled: ${entry.id}`);
  } catch (err) {
    const msg = failureMessage(err);
    ops.failed.set(entry.id, msg);
    writeEnabled(readEnabled().filter((id) => id !== entry.id));
    ops.setError(msg);
    ops.hooks.onLog(`Plugin enable failed: ${entry.id}: ${msg}`);
  }
  ops.onChanged();
}

function disableEntry(ops: PluginOps, entry: PluginRegistryEntry): void {
  ops.host.disable(entry.id, "user-disabled");
  writeEnabled(readEnabled().filter((id) => id !== entry.id));
  ops.setError("");
  ops.onChanged();
  ops.hooks.onLog(`Plugin disabled: ${entry.id}`);
}

/** First run enables compatible defaults; later runs use stored ids. Rejections stay disabled. */
export async function loadRegistryPlugins(
  host: PluginHost,
  hooks: PanelsHooks,
  registry: PluginRegistry,
  registryUrl: string,
): Promise<string[]> {
  const enabled = readEnabled();
  const firstRun = rawEnabledKey() === null;
  const targets = firstRun
    ? registry.plugins.filter((entry) => entry.defaultEnabled && isEntryCompatible(entry))
    : registry.plugins.filter((entry) => enabled.includes(entry.id));
  const results = await Promise.allSettled(
    targets.map(async (entry) => {
      if (host.isPluginActive(entry.id)) {
        await host.waitUntilReady(entry.id);
        return entry.id;
      }
      await host.loadZip(await fetchVerifiedBytes(entry, registryUrl));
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
  if (firstRun) writeEnabled([...new Set([...enabled, ...loaded])]);
  return loaded;
}

/**
 * Make the mounted plugin set match `ids` exactly. A resumed voyage carries its
 * own plugin list, so Continue reconciles to the save instead of the last screen.
 */
export async function applyEnabledPlugins(
  host: PluginHost,
  hooks: PanelsHooks,
  registry: PluginRegistry,
  registryUrl: string,
  ids: string[],
): Promise<void> {
  const wanted = new Set(ids);
  const ops: PluginOps = {
    host,
    hooks,
    registryUrl,
    verified: new Set<string>(),
    failed: new Map<string, string>(),
    setError: () => {},
    onChanged: () => {},
  };
  for (const entry of registry.plugins) {
    if (wanted.has(entry.id) && !host.isPluginActive(entry.id)) await enableEntry(ops, entry);
    else if (!wanted.has(entry.id) && host.isPluginActive(entry.id)) disableEntry(ops, entry);
  }
  writeEnabled([...wanted]);
}

export interface PluginsPanelHandle {
  refresh: () => void;
}

export function mountPluginsPanel(
  host: PluginHost,
  hooks: PanelsHooks,
  registry: PluginRegistry,
  registryUrl: string,
): PluginsPanelHandle {
  const pane = document.getElementById("pane-settings");
  if (!pane) {
    hooks.onLog("plugins panel: #pane-settings missing; panel not mounted");
    return { refresh: () => {} };
  }
  document.getElementById("plugins-panel")?.remove(); // guard against double-mount
  const parent: HTMLElement =
    (pane.querySelector(".settings-content") as HTMLElement | null) ?? pane;

  const section = document.createElement("section");
  section.className = "settings-section";
  section.id = "plugins-panel";
  section.innerHTML = `<h3 style="color: var(--info); letter-spacing: 1px">[ PLUGINS // LEYRIG ]</h3><p id="plugin-status" aria-live="polite"></p><p id="plugin-error" role="alert"></p><p id="plugin-lock" class="plugin-lock" hidden></p><div id="plugin-list"></div>`;

  parent.appendChild(section);

  const errorEl = section.querySelector<HTMLParagraphElement>("#plugin-error");
  const statusEl = section.querySelector<HTMLParagraphElement>("#plugin-status");
  const lockEl = section.querySelector<HTMLParagraphElement>("#plugin-lock");
  const listEl = section.querySelector<HTMLDivElement>("#plugin-list");
  const locked = (): boolean => hooks.isLocked?.() ?? false;

  const ops: PluginOps = {
    host,
    hooks,
    registryUrl,
    verified: new Set<string>(),
    failed: new Map<string, string>(),
    setError: (msg) => {
      if (errorEl) errorEl.textContent = msg;
    },
    onChanged: () => refresh(),
  };

  const refresh = (): void => {
    if (!listEl) return;
    const activeCount = registry.plugins.filter((entry) => host.isPluginActive(entry.id)).length;
    if (statusEl) statusEl.textContent = `${activeCount} active`;
    if (lockEl) {
      lockEl.hidden = !locked();
      lockEl.textContent = locked()
        ? "Plugin cargo is sealed for this voyage. Change it from the title screen."
        : "";
    }
    // Keep keyboard focus on the same plugin's toggle across the rebuild.
    const focusedId =
      document.activeElement instanceof HTMLInputElement
        ? document.activeElement.dataset.pluginId
        : undefined;
    listEl.replaceChildren();
    for (const entry of registry.plugins) {
      const active = host.isPluginActive(entry.id);
      const row = document.createElement("div");
      row.className = "audio-control-row plugin-row";
      row.dataset.pluginId = entry.id;
      const label = document.createElement("span");
      label.textContent = `${entry.name} v${entry.version}${active ? "" : " (disabled)"} — ${entry.description} — ${statusOf(ops, entry)}`;
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = isOn(ops, entry);
      toggle.disabled = locked();
      toggle.dataset.pluginId = entry.id;
      toggle.setAttribute("aria-label", `Toggle plugin ${entry.name}`);
      toggle.addEventListener("change", () => {
        if (locked()) {
          toggle.checked = !toggle.checked;
          return;
        }
        if (toggle.checked) void enableEntry(ops, entry);
        else disableEntry(ops, entry);
      });
      row.append(label, toggle);
      listEl.appendChild(row);
    }
    if (focusedId) {
      const restored = [...listEl.querySelectorAll<HTMLInputElement>("input[data-plugin-id]")].find(
        (t) => t.dataset.pluginId === focusedId,
      );
      restored?.focus();
    }
  };

  refresh();
  return { refresh };
}

/** Wooden cargo crate artwork for the departure screen (decorative). */
const CRATE_SVG = `<svg viewBox="0 0 64 48" aria-hidden="true" focusable="false">
  <rect class="crate-box" x="2" y="4" width="60" height="42" rx="2"/>
  <path class="crate-plank" d="M2 14h60M2 24h60M2 34h60"/>
  <path class="crate-brace" d="M6 8l52 34M58 8L6 42"/>
  <circle class="crate-nail" cx="7" cy="9" r="2"/>
  <circle class="crate-nail" cx="57" cy="9" r="2"/>
  <circle class="crate-nail" cx="7" cy="41" r="2"/>
  <circle class="crate-nail" cx="57" cy="41" r="2"/>
  <rect class="crate-stamp" x="20" y="18" width="24" height="12" rx="1"/>
</svg>`;

/** Pickable plugin crates for the departure screen. */
export function mountPluginCrates(
  host: PluginHost,
  hooks: PanelsHooks,
  registry: PluginRegistry,
  registryUrl: string,
): PluginsPanelHandle {
  const container = document.getElementById("plugin-crates");
  if (!container) return { refresh: () => {} };

  const ops: PluginOps = {
    host,
    hooks,
    registryUrl,
    verified: new Set<string>(),
    failed: new Map<string, string>(),
    setError: (msg) => {
      const error = document.getElementById("departure-error");
      if (error) error.textContent = msg;
    },
    onChanged: () => refresh(),
  };
  const locked = (): boolean => hooks.isLocked?.() ?? false;

  const refresh = (): void => {
    container.replaceChildren();
    for (const entry of registry.plugins) {
      const compatible = isEntryCompatible(entry);
      const crate = document.createElement("label");
      crate.className = "crate";
      crate.dataset.pluginId = entry.id;

      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.className = "crate-toggle";
      toggle.checked = isOn(ops, entry);
      toggle.disabled = !compatible || locked();
      toggle.dataset.pluginId = entry.id;
      toggle.setAttribute("aria-label", `Cargo crate ${entry.name}`);
      toggle.addEventListener("change", () => {
        if (toggle.checked) void enableEntry(ops, entry);
        else disableEntry(ops, entry);
      });

      const art = document.createElement("span");
      art.className = "crate-art";
      art.innerHTML = CRATE_SVG;
      const name = document.createElement("span");
      name.className = "crate-name";
      name.textContent = entry.name;
      const meta = document.createElement("span");
      meta.className = "crate-meta";
      meta.textContent = `v${entry.version} · ${statusOf(ops, entry)}`;
      crate.append(toggle, art, name, meta);
      container.appendChild(crate);
    }
  };

  refresh();
  return { refresh };
}
