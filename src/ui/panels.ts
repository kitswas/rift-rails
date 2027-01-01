// Plugins panel and departure crates: mounts into Settings and the departure screen.
// Registry is the sole plugin list; the plugin session owns membership and lifecycle.
import type { PluginSession } from "../game/pluginSession";
import { cargoPlugins, isEntryCompatible } from "../game/pluginRegistry";
import type { PluginRegistry, PluginRegistryEntry } from "../game/pluginRegistry";
import { PERMISSION_NOTES } from "../game/pluginPermissions";
import { MAX_CRATE_COLUMNS, MIN_CRATE_COLUMNS, MIN_CRATE_PX } from "../game/policy";
import { crateFootprint, packCrates, tierScales } from "./cratePacking";
import { createSeal, sealGlyph } from "./seal";

export interface PanelsHooks {
  onLog: (msg: string) => void;
  /** True while a voyage is active: plugin membership is fixed for the run. */
  isLocked?: () => boolean;
}

export interface PluginsPanelHandle {
  refresh: () => void;
}

export function mountPluginsPanel(
  session: PluginSession,
  hooks: PanelsHooks,
  registry: PluginRegistry,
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
  section.innerHTML = `<h3 style="color: var(--info); letter-spacing: 1px">Plugins</h3><p id="plugin-status" aria-live="polite"></p><p id="plugin-lock" class="plugin-lock" hidden></p><div id="plugin-list"></div>`;

  parent.appendChild(section);

  const statusEl = section.querySelector<HTMLParagraphElement>("#plugin-status");
  const lockEl = section.querySelector<HTMLParagraphElement>("#plugin-lock");
  const listEl = section.querySelector<HTMLDivElement>("#plugin-list");

  const refresh = (): void => {
    if (!listEl) return;
    const activeCount = registry.plugins.filter((entry) => session.isRunning(entry.id)).length;
    if (statusEl) statusEl.textContent = `${activeCount} of ${registry.plugins.length} active`;
    if (lockEl) {
      // The panel is only reachable mid-voyage, where cargo is fixed: read-only.
      lockEl.hidden = false;
      lockEl.textContent =
        "Cargo is fixed for this Voyage. Manage plugins from the departure manifest.";
    }
    listEl.replaceChildren();
    for (const entry of registry.plugins) {
      if (!session.isRunning(entry.id)) continue;
      const row = document.createElement("div");
      row.className = "audio-control-row plugin-row";
      row.dataset.pluginId = entry.id;
      const label = document.createElement("span");
      label.className = "plugin-row-label";
      label.textContent = `${entry.name} v${entry.version}`;
      const description = document.createElement("span");
      description.className = "plugin-row-description";
      description.textContent = `: ${entry.description}`;
      description.title = entry.description;
      row.append(label, description);
      const showHint = (): void => hooks.onLog(`${entry.name}: ${entry.description}`);
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.addEventListener("click", showHint);
      row.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        showHint();
      });
      listEl.appendChild(row);
    }
  };

  refresh();
  // One owner: a change from any surface repaints this one too.
  session.subscribe(() => refresh());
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
  // Whole kilobytes only: a manifest weight is not something to do decimals on.
  return `${Math.round(bytes / 1024)} KB`;
}

/** Player-facing label for a plugin's verification status. */
function statusLabel(status: string): string {
  if (status === "verified") return "Verified";
  if (status === "failed") return "Failed";
  if (status === "incompatible") return "Incompatible";
  return "Unverified";
}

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
function barcodeWidths(text: string): number[] {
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
function barcodeHtml(text: string): string {
  return barcodeWidths(text)
    .map((width) =>
      width > 0 ? `<i style="flex-grow:${width}"></i>` : `<s style="flex-grow:${-width}"></s>`,
    )
    .join("");
}

/** Detail view under the scanner: full manifest before onboarding a crate. */
function renderScanner(
  container: HTMLElement,
  session: PluginSession,
  entry: PluginRegistryEntry | null,
  locked: boolean,
): void {
  container.replaceChildren();
  const idLabel = document.getElementById("scanner-id");
  if (idLabel) idLabel.textContent = entry ? entry.id : "No crate selected";
  if (!entry) {
    const empty = document.createElement("div");
    empty.className = "scanner__empty";
    empty.innerHTML = `<svg viewBox="0 0 48 48" width="46" height="46" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="21" cy="21" r="12"/><path d="M30 30l10 10"/></svg><span>Select a crate in the cargo bay to see its manifest.</span>`;
    container.appendChild(empty);
    return;
  }
  const status = session.statusOf(entry);
  const loaded = session.isOn(entry);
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
    ["Version", `v${entry.version}`],
    ["Size", formatCargoSize(entry.bytes)],
    ["Seal", `${sealGlyph(status)} ${statusLabel(status)}`],
    ["Default", entry.defaultEnabled ? "On by default" : "Optional"],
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
    none.textContent = "No permissions requested.";
    perms.appendChild(none);
  }
  for (const permission of entry.permissions) {
    const item = document.createElement("li");
    item.textContent = `${permission}: ${PERMISSION_NOTES[permission] ?? "Requested by the plugin"}`;
    perms.appendChild(item);
  }

  // Two-step cargo: verify first, then the Onboard action appears.
  const verified = session.isVerified(entry.id);
  const failed = status === "failed";
  const action = document.createElement("button");
  action.type = "button";
  action.id = "scanner-onboard";
  action.className = "scanner__action";
  action.setAttribute("aria-pressed", String(loaded));
  // A failed crate stays retryable: the failure is evidence, not a dead end.
  action.disabled = locked || !compatible;
  action.textContent = loaded
    ? "Offload crate"
    : failed
      ? "Retry verification"
      : verified
        ? "Onboard crate"
        : "Download and verify";
  action.addEventListener("click", () => {
    const done = (): void => {
      const error = document.getElementById("departure-error");
      if (error) error.textContent = session.view(entry.id).reason;
    };
    if (loaded) void session.setEnabled(entry.id, false).then(done);
    else if (verified) void session.onboard(entry).then(done);
    else void session.verify(entry).then(done);
  });

  const reason = document.createElement("p");
  reason.className = "scanner__reason";
  reason.textContent = !compatible
    ? `Requires host API ${entry.minApi}; this build is older.`
    : locked
      ? "Cargo is locked for this Voyage."
      : status === "failed"
        ? session.view(entry.id).reason || "This crate failed verification."
        : "";

  container.append(barcode, hash, facts, desc, perms, action, reason);
}

/** Pickable plugin crates for the departure screen, scanned before onboarding. */
export function mountPluginCrates(
  session: PluginSession,
  hooks: PanelsHooks,
  registry: PluginRegistry,
): PluginsPanelHandle {
  const container = document.getElementById("plugin-crates");
  const scanner = document.getElementById("scanner-body");
  if (!container) return { refresh: () => {} };
  let selectedId: string | null = null;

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

    const cargo = cargoPlugins(registry);
    const sizes = cargo.map((entry) => entry.bytes);
    const footprints = sizes.map((bytes) => crateFootprint(bytes));
    const scales = tierScales(sizes);
    const { placements } = packCrates(footprints, columns);
    cargo.forEach((entry, index) => {
      const placement = placements[index];
      if (!placement) return;
      const status = session.statusOf(entry);
      const loaded = session.isOn(entry);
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
        `Cargo crate ${entry.name}, ${loaded ? "onboarded" : "not onboarded"}, ${statusLabel(status)}`,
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
      const entry = cargo.find((item) => item.id === selectedId) ?? null;
      renderScanner(scanner, session, entry, locked());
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
  session.subscribe(() => refresh());
  return { refresh };
}
