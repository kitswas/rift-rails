// Plugins panel and departure crates: mounts into Settings and the departure screen.
// Registry is the sole plugin list; pluginSettings owns membership and lifecycle.
import type { PluginHost } from "../game/host";
import { isEntryCompatible, fetchVerifiedPluginZip } from "../game/pluginRegistry";
import type { PluginRegistry, PluginRegistryEntry } from "../game/pluginRegistry";
import { ENABLED_KEY, pluginSettings } from "../game/pluginSettings";
import type { PluginSettings } from "../game/pluginSettings";
import { crateFootprint, packCrates, tierScales } from "./cratePacking";
import { createSeal, sealGlyph } from "./seal";

export { ENABLED_KEY };

/** Verified zip bytes shared by every surface, so onboarding never re-downloads. */
const verifiedZips = new Map<string, ArrayBuffer>();

export function readEnabled(): string[] {
  return pluginSettings.enabled;
}

/** Kept for existing call sites: mutations go through the one owner. */
export function writeEnabled(ids: string[]): void {
  void pluginSettings.setAll(ids);
}

export interface PanelsHooks {
  onLog: (msg: string) => void;
  /** True while a voyage is active: plugin membership is fixed for the run. */
  isLocked?: () => boolean;
}

function failureMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** Download + hash-verify, then require the zip manifest to match its registry entry. */
async function fetchVerifiedBytes(
  entry: PluginRegistryEntry,
  registryUrl: string,
): Promise<ArrayBuffer> {
  return fetchVerifiedPluginZip(entry, registryUrl);
}

/** Shared state for every place that can toggle a plugin. */
interface PluginOps {
  host: PluginHost;
  hooks: PanelsHooks;
  registryUrl: string;
  settings: PluginSettings;
  setError: (msg: string) => void;
  onChanged: () => void;
}

function statusOf(ops: PluginOps, entry: PluginRegistryEntry): string {
  const lifecycle = ops.settings.lifecycleOf(entry.id);
  if (lifecycle === "failed") return "failed";
  if (!isEntryCompatible(entry)) return "incompatible";
  if (lifecycle === "ready" || lifecycle === "verified" || lifecycle === "enabled") {
    return "verified";
  }
  return "unverified";
}

function isOn(ops: PluginOps, entry: PluginRegistryEntry): boolean {
  return ops.settings.isEnabled(entry.id) && ops.host.isPluginActive(entry.id);
}

async function enableEntry(ops: PluginOps, entry: PluginRegistryEntry): Promise<void> {
  if (!(await verifyEntry(ops, entry))) return;
  await onboardEntry(ops, entry);
}

/** Download and check hash + manifest. Nothing is mounted yet. */
async function verifyEntry(ops: PluginOps, entry: PluginRegistryEntry): Promise<boolean> {
  ops.settings.markVerifying(entry.id);
  try {
    if (!isEntryCompatible(entry)) throw new Error(`plugin ${entry.id} is incompatible`);
    const bytes = verifiedZips.get(entry.id) ?? (await fetchVerifiedBytes(entry, ops.registryUrl));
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
}

/** Mount an already-verified crate and remember it as enabled. */
async function onboardEntry(ops: PluginOps, entry: PluginRegistryEntry): Promise<void> {
  // Already running (boot race, or enabled outside this screen): just agree with it.
  if (ops.host.isPluginActive(entry.id)) {
    await ops.settings.enable(entry.id);
    ops.settings.markMounted(entry.id);
    ops.onChanged();
    return;
  }
  const bytes = verifiedZips.get(entry.id);
  if (!bytes) {
    ops.setError("Verify the crate before onboarding it.");
    return;
  }
  try {
    await ops.host.waitUntilStopped(entry.id);
    await ops.host.loadZip(bytes);
    await ops.settings.enable(entry.id);
    ops.settings.markMounted(entry.id);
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
}

function disableEntry(ops: PluginOps, entry: PluginRegistryEntry): void {
  ops.host.disable(entry.id, "user-disabled");
  void ops.settings.disable(entry.id);
  ops.settings.markStopped(entry.id);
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
  const firstRun = !pluginSettings.hasStoredList();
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
    settings: pluginSettings,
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

  const ops: PluginOps = {
    host,
    hooks,
    registryUrl,
    settings: pluginSettings,
    setError: (msg) => {
      if (errorEl) errorEl.textContent = msg;
    },
    onChanged: () => refresh(),
  };

  const refresh = (): void => {
    if (!listEl) return;
    const activeCount = registry.plugins.filter((entry) => host.isPluginActive(entry.id)).length;
    if (statusEl) statusEl.textContent = `${activeCount} of ${registry.plugins.length} active`;
    if (lockEl) {
      // The panel is only reachable mid-voyage, where cargo is fixed: read-only.
      lockEl.hidden = false;
      lockEl.textContent =
        "Cargo is fixed for this voyage. Manage plugins from the departure manifest.";
    }
    listEl.replaceChildren();
    for (const entry of registry.plugins) {
      const active = host.isPluginActive(entry.id);
      const row = document.createElement("div");
      row.className = "audio-control-row plugin-row";
      row.dataset.pluginId = entry.id;
      const label = document.createElement("span");
      label.textContent = `${entry.name} v${entry.version} - ${active ? "active" : "off"} - ${statusOf(ops, entry)}`;
      row.append(label);
      listEl.appendChild(row);
    }
  };

  refresh();
  // One owner: a change from any surface repaints this one too.
  pluginSettings.subscribe(() => refresh());
  return { refresh };
}

/** Wooden cargo crate face shared by every crate (decorative). */
const CRATE_SVG = `<svg class="crate__art" viewBox="0 0 160 128" aria-hidden="true" focusable="false">
  <rect class="crate__shadow" x="8" y="10" width="148" height="114" rx="3"/>
  <rect class="crate__body" x="4" y="4" width="148" height="114" rx="3"/>
  <rect class="crate__panel" x="14" y="18" width="128" height="86" rx="1"/>
  <path class="crate__slat" d="M40 18v86M66 18v86M92 18v86M118 18v86"/>
  <path class="crate__brace" d="M16 96L140 26"/>
  <path class="crate__brace-edge" d="M16 96L140 26"/>
  <rect class="crate__rail" x="4" y="4" width="148" height="13"/>
  <rect class="crate__rail" x="4" y="105" width="148" height="13"/>
  <rect class="crate__rail" x="4" y="4" width="10" height="114"/>
  <rect class="crate__rail" x="146" y="4" width="6" height="114"/>
  <path class="crate__rail-edge" d="M4 17h148M4 105h148M14 4v114M146 4v114"/>
  <g class="crate__strap">
    <rect x="46" y="6" width="7" height="110" fill="var(--wood-shadow)" opacity=".55"/>
    <rect x="106" y="6" width="7" height="110" fill="var(--wood-shadow)" opacity=".55"/>
    <rect x="44" y="60" width="11" height="9" fill="var(--panel-sub-bg)" stroke="var(--wood-shadow)"/>
    <rect x="104" y="60" width="11" height="9" fill="var(--panel-sub-bg)" stroke="var(--wood-shadow)"/>
  </g>
  ${[
    [9, 9],
    [151, 9],
    [9, 118],
    [151, 118],
  ]
    .map(
      ([x = 0, y = 0]) => `
    <circle class="crate__nail" cx="${x}" cy="${y}" r="3.2"/>
    <circle class="crate__nail-shine" cx="${x - 0.8}" cy="${y - 0.8}" r="1"/>`,
    )
    .join("")}
</svg>`;

/** Wide crate face (2.5:1) for plugins big enough to span two columns. */
const WIDE_CRATE_SVG = `<svg class="crate__art" viewBox="0 0 200 80" aria-hidden="true" focusable="false">
  <rect class="crate__shadow" x="8" y="8" width="188" height="68" rx="3"/>
  <rect class="crate__body" x="4" y="4" width="188" height="68" rx="3"/>
  <rect class="crate__panel" x="14" y="16" width="168" height="44" rx="1"/>
  <path class="crate__slat" d="M40 16v44M66 16v44M92 16v44M118 16v44M144 16v44M170 16v44"/>
  <path class="crate__brace" d="M16 56L184 20"/>
  <path class="crate__brace-edge" d="M16 56L184 20"/>
  <rect class="crate__rail" x="4" y="4" width="188" height="10"/>
  <rect class="crate__rail" x="4" y="62" width="188" height="10"/>
  <rect class="crate__rail" x="4" y="4" width="10" height="68"/>
  <rect class="crate__rail" x="186" y="4" width="6" height="68"/>
  <path class="crate__rail-edge" d="M4 14h188M4 62h188M14 4v68M186 4v68"/>
  <g class="crate__strap">
    <rect x="58" y="6" width="7" height="64" fill="var(--wood-shadow)" opacity=".55"/>
    <rect x="132" y="6" width="7" height="64" fill="var(--wood-shadow)" opacity=".55"/>
    <rect x="56" y="34" width="11" height="9" fill="var(--panel-sub-bg)" stroke="var(--wood-shadow)"/>
    <rect x="130" y="34" width="11" height="9" fill="var(--panel-sub-bg)" stroke="var(--wood-shadow)"/>
  </g>
  ${[
    [9, 9],
    [191, 9],
    [9, 70],
    [191, 70],
  ]
    .map(
      ([x = 0, y = 0]) => `
    <circle class="crate__nail" cx="${x}" cy="${y}" r="3.2"/>
    <circle class="crate__nail-shine" cx="${x - 0.8}" cy="${y - 0.8}" r="1"/>`,
    )
    .join("")}
</svg>`;

function formatCargoSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

// ---- cargo bay shelf -------------------------------------------------------
// A crate never shrinks below a readable floor; the shelf just fits fewer.
const MIN_CRATE_PX = 132;
const MIN_CRATE_COLUMNS = 2;
const MAX_CRATE_COLUMNS = 4;

// ---- cargo barcode ---------------------------------------------------------
// Code 39: nine elements per character, alternating bar/space, three wide.
// Enough to look and read like a real label without a dependency.
const CODE39: Record<string, string> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  ".": "wwnnnnwnn",
  " ": "nwwnnnwnn",
  "*": "nwnnwnwnn",
};

/** Bar/space widths for `text`; positive = bar, negative = space. */
export function barcodeWidths(text: string): number[] {
  const clean = text
    .toUpperCase()
    .replace(/[^0-9A-Z\-. ]/g, "")
    .slice(0, 16);
  const widths: number[] = [];
  for (const char of `*${clean}*`) {
    const pattern = CODE39[char] ?? CODE39["-"]; // "-" is a valid printable fallback
    for (let i = 0; i < 9; i += 1) {
      const wide = pattern?.[i] === "w";
      const width = wide ? 3 : 1;
      widths.push(i % 2 === 0 ? width : -width);
    }
  }
  return widths;
}

/** Proportional flex bars: the label stays sharp at any crate size. */
export function barcodeHtml(text: string): string {
  return barcodeWidths(text)
    .map((width) =>
      width > 0 ? `<i style="flex-grow:${width}"></i>` : `<s style="flex-grow:${-width}"></s>`,
    )
    .join("");
}

const PERMISSION_NOTES: Record<string, string> = {
  "voyage:adjustResource": "can add or remove Hull, Fuel, Energy, Flux or Reputation",
  "voyage:executeAction": "can trigger a voyage action on your behalf",
  "voyage:explore": "can survey the current Realm",
  "voyage:desperate": "can turn Hull into Fuel",
  "net:fetch": "can reach the network",
};

/** Detail view under the scanner: full manifest before onboarding a crate. */
function renderScanner(
  container: HTMLElement,
  ops: PluginOps,
  entry: PluginRegistryEntry | null,
  locked: boolean,
): void {
  container.replaceChildren();
  const idLabel = document.getElementById("scanner-id");
  if (idLabel) idLabel.textContent = entry ? entry.id : "idle";
  if (!entry) {
    const empty = document.createElement("div");
    empty.className = "scanner__empty";
    empty.innerHTML = `<svg viewBox="0 0 48 48" width="46" height="46" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="21" cy="21" r="12"/><path d="M30 30l10 10"/></svg><span>Select a crate from the cargo bay to inspect its manifest.</span>`;
    container.appendChild(empty);
    return;
  }
  const status = statusOf(ops, entry);
  const loaded = isOn(ops, entry);
  const compatible = isEntryCompatible(entry);

  const barcode = document.createElement("div");
  barcode.className = "barcode scanner__barcode";
  barcode.setAttribute("aria-hidden", "true");
  barcode.innerHTML = barcodeHtml(entry.sha256.slice(0, 12));

  const hash = document.createElement("p");
  hash.className = "scanner__hash";
  hash.textContent = `sha256 ${entry.sha256}`;

  const facts = document.createElement("dl");
  facts.className = "scanner__facts";
  const rows: [string, string][] = [
    ["Cargo", entry.name],
    ["Issue", `v${entry.version}`],
    ["Weight", formatCargoSize(entry.bytes)],
    ["Seal", `${sealGlyph(status)} ${status}`],
    ["Default", entry.defaultEnabled ? "boarded on first run" : "opt-in"],
  ];
  for (const [term, value] of rows) {
    const div = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = value;
    div.append(dt, dd);
    facts.appendChild(div);
  }

  const desc = document.createElement("p");
  desc.className = "scanner__desc";
  desc.textContent = entry.description;

  const perms = document.createElement("ul");
  perms.className = "scanner__perms";
  if (entry.permissions.length === 0) {
    const none = document.createElement("li");
    none.textContent = "No permits requested.";
    perms.appendChild(none);
  }
  for (const permission of entry.permissions) {
    const item = document.createElement("li");
    item.textContent = `${permission} - ${PERMISSION_NOTES[permission] ?? "requested by the plugin"}`;
    perms.appendChild(item);
  }

  // Two-step cargo: verify first, then the Onboard action appears.
  const verified = ops.settings.isVerified(entry.id);
  const failed = status === "failed";
  const action = document.createElement("button");
  action.type = "button";
  action.id = "scanner-onboard";
  action.className = "scanner__action";
  action.setAttribute("aria-pressed", String(loaded));
  // A failed crate stays retryable: the failure is evidence, not a dead end.
  action.disabled = locked || !compatible;
  action.textContent = loaded
    ? "Offload this crate"
    : failed
      ? "Retry verification"
      : verified
        ? "Onboard this crate"
        : "Download and verify";
  action.addEventListener("click", () => {
    if (loaded) disableEntry(ops, entry);
    else if (verified) void onboardEntry(ops, entry);
    else void verifyEntry(ops, entry);
  });

  const reason = document.createElement("p");
  reason.className = "scanner__reason";
  reason.textContent = !compatible
    ? `Requires host API ${entry.minApi}; this build is older.`
    : locked
      ? "Cargo is sealed for this voyage."
      : status === "failed"
        ? ops.settings.stateOf(entry.id).reason || "This crate failed verification."
        : "";

  container.append(barcode, hash, facts, desc, perms, action, reason);
}

/** Pickable plugin crates for the departure screen, scanned before onboarding. */
export function mountPluginCrates(
  host: PluginHost,
  hooks: PanelsHooks,
  registry: PluginRegistry,
  registryUrl: string,
): PluginsPanelHandle {
  const container = document.getElementById("plugin-crates");
  const scanner = document.getElementById("scanner-body");
  if (!container) return { refresh: () => {} };
  let selectedId: string | null = null;

  const ops: PluginOps = {
    host,
    hooks,
    registryUrl,
    settings: pluginSettings,
    setError: (msg) => {
      const error = document.getElementById("departure-error");
      if (error) error.textContent = msg;
    },
    onChanged: () => refresh(),
  };
  const locked = (): boolean => hooks.isLocked?.() ?? false;
  const gapPx = (): number => parseFloat(getComputedStyle(container).columnGap) || 0;

  /** Columns a shelf of this width can hold without squeezing a crate below its floor. */
  const columnsFor = (width: number): number => {
    const gap = gapPx();
    const fit = Math.floor((width + gap) / (MIN_CRATE_PX + gap));
    return Math.max(MIN_CRATE_COLUMNS, Math.min(MAX_CRATE_COLUMNS, fit));
  };

  let lastColumns = -1;
  let lastWidth = -1;
  const refresh = (): void => {
    // A re-render removes the focused crate; remember it and restore after.
    const focusedId =
      document.activeElement instanceof HTMLElement
        ? document.activeElement.dataset.pluginId
        : undefined;
    container.replaceChildren();
    const width = container.getBoundingClientRect().width || 0;
    const columns = columnsFor(width);
    lastColumns = columns;
    lastWidth = width;
    const gap = gapPx();
    const cellWidth = columns > 0 ? (width - (columns - 1) * gap) / columns : 0;
    container.style.setProperty("--bay-columns", String(columns));
    // Crate art is 5:4, so one shelf row is 4/5 of a cell.
    container.style.setProperty("--bay-row", `${Math.round(cellWidth * 0.8)}px`);

    const sizes = registry.plugins.map((entry) => entry.bytes);
    const footprints = sizes.map((bytes) => crateFootprint(bytes));
    const scales = tierScales(sizes);
    const { placements } = packCrates(footprints, columns);
    registry.plugins.forEach((entry, index) => {
      const placement = placements[index];
      if (!placement) return;
      const status = statusOf(ops, entry);
      const loaded = isOn(ops, entry);
      const selected = selectedId === entry.id;
      const wide = placement.spanW > placement.spanH;

      const crate = document.createElement("button");
      crate.type = "button";
      crate.className = "crate";
      crate.dataset.pluginId = entry.id;
      crate.dataset.loaded = String(loaded);
      crate.dataset.selected = String(selected);
      crate.dataset.wide = String(wide);
      crate.setAttribute("aria-pressed", String(selected));
      crate.setAttribute(
        "aria-label",
        `Cargo crate ${entry.name}, ${loaded ? "onboarded" : "not onboarded"}, ${status}`,
      );
      crate.style.gridColumn = `${placement.col + 1} / span ${placement.spanW}`;
      crate.style.gridRow = `${placement.row + 1} / span ${placement.spanH}`;
      crate.style.setProperty("--scale", (scales[index] ?? 1).toFixed(2));
      crate.title = entry.description;
      crate.addEventListener("click", () => {
        selectedId = selectedId === entry.id ? null : entry.id;
        refresh();
      });

      const plate = document.createElement("span");
      plate.className = "crate__plate";
      plate.innerHTML = `<span class="crate__name"></span><span class="barcode crate__barcode" aria-hidden="true">${barcodeHtml(entry.sha256.slice(0, 12))}</span>`;
      const name = plate.querySelector(".crate__name");
      if (name) name.textContent = entry.name;

      const art = document.createElement("span");
      art.innerHTML = wide ? WIDE_CRATE_SVG : CRATE_SVG;

      crate.append(...art.children, plate, createSeal(status));
      container.appendChild(crate);
    });

    if (scanner) {
      const entry = registry.plugins.find((item) => item.id === selectedId) ?? null;
      renderScanner(scanner, ops, entry, locked());
    }

    if (focusedId) {
      container.querySelector<HTMLElement>(`.crate[data-plugin-id="${focusedId}"]`)?.focus();
    }
  };

  // The shelf re-packs when the bay changes size: column count or cell width.
  // Deferred to the next frame so the re-pack never runs inside the observer
  // callback that it would re-trigger (ResizeObserver loop).
  if (typeof ResizeObserver !== "undefined") {
    let pendingFrame = 0;
    const observer = new ResizeObserver(() => {
      const width = container.getBoundingClientRect().width || 0;
      if (columnsFor(width) === lastColumns && Math.abs(width - lastWidth) <= 1) return;
      if (pendingFrame) cancelAnimationFrame(pendingFrame);
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = 0;
        refresh();
      });
    });
    observer.observe(container);
  }

  refresh();
  // One owner: a change from any surface repaints this one too.
  pluginSettings.subscribe(() => refresh());
  return { refresh };
}
