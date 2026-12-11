// Tutorial bootstrap: load the standalone corvus-tutorial plugin on demand.
// Membership is never persisted into the normal enabled set: the plugin mounts
// for the tutorial session only and stays out of ordinary voyages.
import type { PluginHost } from "./host";
import { GAME_DATA } from "./data";
import type { PluginRegistry } from "./pluginRegistry";
import { fetchVerifiedPluginZip } from "./pluginRegistry";
import type { Voyage } from "./voyage";
import type { SaveState, YardItem } from "./types";

export const TUTORIAL_PLUGIN_ID = "corvus-tutorial";

export interface TutorialDeps {
  host: Pick<PluginHost, "isPluginActive" | "loadZip" | "waitUntilReady">;
  /** Resolves once bundled plugin zips have been loaded (or skipped). */
  bundledPluginsReady: () => Promise<string[]>;
  /** Re-render the plugins panel after membership changes. */
  refresh: () => void;
  /** The audited plugin catalog; the tutorial is fetched through it like any other plugin. */
  getRegistry: () => PluginRegistry;
  getRegistryUrl: () => string;
  /** Test seam: override the download; production always goes through the registry. */
  fetchZip?: () => Promise<ArrayBuffer>;
}

export interface TutorialModule {
  loadTutorialPlugin(): Promise<void>;
}

export function createTutorial(deps: TutorialDeps): TutorialModule {
  const { host, bundledPluginsReady, refresh } = deps;
  const fetchZip =
    deps.fetchZip ??
    (async () => {
      const entry = deps.getRegistry().plugins.find((plugin) => plugin.id === TUTORIAL_PLUGIN_ID);
      if (!entry) throw new Error(`tutorial plugin missing from registry: ${TUTORIAL_PLUGIN_ID}`);
      return fetchVerifiedPluginZip(entry, deps.getRegistryUrl());
    });

  const loadTutorialPlugin = async (): Promise<void> => {
    await bundledPluginsReady();
    if (!host.isPluginActive(TUTORIAL_PLUGIN_ID)) {
      const manifest = await host.loadZip(await fetchZip());
      if (manifest.id !== TUTORIAL_PLUGIN_ID) throw new Error("invalid tutorial plugin package");
    }
    await host.waitUntilReady(TUTORIAL_PLUGIN_ID);
    if (!host.isPluginActive(TUTORIAL_PLUGIN_ID))
      throw new Error("tutorial plugin failed to start");
    refresh();
  };

  return { loadTutorialPlugin };
}

/**
 * Corvus, the mentor: one request at a time in a fixed panel, the correct
 * control highlighted and every off-path control locked, each step gated by
 * the real action that teaches it. The escort contract is the spine:
 * accepting it is step 3, its payout at the Sanctuary hub funds the depot
 * visit that closes the tutorial.
 */
export const MENTOR_SEEN_KEY = "rift.tutorial.mentor.seen";
const ESCORT_MISSION_ID = "corvus-tutorial:escort-corvus";
function astroItem(): YardItem {
  const astro = GAME_DATA.yard.astro;
  if (!astro) throw new Error("yard astro missing from GAME_DATA");
  return astro;
}
const ASTRO: YardItem = astroItem();

interface MentorStep {
  request: string;
  react: string;
  targets: string[];
  done: (s: SaveState, base: SaveState) => boolean;
}

// Locked route: siphon at both salvage stops keeps the four-jump Fuel budget
// (start 10, 2 per jump at tier 0, +5 per siphon). The Astrolabe step accepts
// reaching the depot short of its Flux cost instead of trapping the player.
const MENTOR_STEPS: MentorStep[] = [
  {
    request:
      "The Crucible needs Fuel, Conductor. Watch the gauges, or the cold between Realms will crack the Train. Survey this hub first.",
    react:
      "Hardly inspiring. The board and depot stand open — we need supplies before the next jump.",
    targets: ["#btn-explore"],
    done: (s) => s.isSurveyed,
  },
  {
    request:
      "Now the Mission Board. My escort card is pinned there — three stops of road, pay at the Sanctuary.",
    react: "Corvus taps the board. There — Escort Master Corvus, free to take.",
    targets: ['[data-act-id="hub_mission"]'],
    done: (s) => s.phase === GAME_DATA.phases.mission_board,
  },
  {
    request:
      "Take my card. Three stops walk themselves — salvage, salvage, the wilds — then the hub pays us both.",
    react: "Corvus seals it with a bow. Contract ours; the road decides the rest.",
    targets: [`[data-mission-id="${ESCORT_MISSION_ID}"]`],
    done: (s) => s.mission?.id === ESCORT_MISSION_ID,
  },
  {
    request:
      "Do make haste. When your Energy runs out, only a Rift Jump will refill it — and this one costs Fuel.",
    react: "Corvus braces as the rails split. Energy returns with the landing.",
    targets: ["#btn-travel"],
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    request: "New realm, same law: survey before you spend. One Energy to see, then act.",
    react: "Smell that stench? The air is thick with Flux. Do not try to take everything at once.",
    targets: ["#btn-explore"],
    done: (s) => s.isSurveyed,
  },
  {
    request:
      "Ignorance is rampant in this cab. Siphon the vapors for Fuel. Do not leave a Sector Node empty-handed.",
    react: "Corvus counts the take. The road onward is bought.",
    targets: ['[data-act-id="res_siphon"]'],
    done: (s, base) => s.fuel > base.fuel,
  },
  {
    request: "Stop worked, bunkers counted. Jump again — salvage country once more.",
    react: "Corvus rides quiet through the jump.",
    targets: ["#btn-travel"],
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    request: "Another realm. Survey before you spend.",
    react: "Smell that stench? The air is thick with Flux. Do not try to take everything at once.",
    targets: ["#btn-explore"],
    done: (s) => s.isSurveyed,
  },
  {
    request: "Siphon the vapors for Fuel again — the jumps ahead are long.",
    react: "Corvus counts the take. The road onward is bought.",
    targets: ['[data-act-id="res_siphon"]'],
    done: (s, base) => s.fuel > base.fuel,
  },
  {
    request: "Wilds ahead. Hold course — jump onward.",
    react: "Corvus rides quiet through the jump.",
    targets: ["#btn-travel"],
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    request:
      "Last jump of the escort. The Sanctuary hub pays on arrival — steel yourself, then go.",
    react: "Corvus gathers his veil. Home ground, at last.",
    targets: ["#btn-travel"],
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    request: "Sanctuary at last. Survey the hub, then visit the depot.",
    react: "The depot stands open — modules next.",
    targets: ["#btn-explore"],
    done: (s) => s.isSurveyed,
  },
  {
    request: "Visit the depot.",
    react: "Browse the modules aboard.",
    targets: ['[data-act-id="hub_yard"]'],
    done: (s) => s.phase === GAME_DATA.phases.yard_root,
  },
  {
    request: "Browse Modules.",
    react: "The Astrolabe steers when the rails split.",
    targets: ['[data-act-id="hub_yard_module"]'],
    done: (s) => s.phase === GAME_DATA.phases.yard_category,
  },
  {
    request: "Buy the Astrolabe.",
    react: "Steering secured.",
    targets: ['[data-yard-id="astro"]'],
    done: (s) =>
      s.module === ASTRO.name ||
      (s.phase === GAME_DATA.phases.yard_category && s.flux < ASTRO.cost),
  },
];

export interface MentorDeps {
  voyage: Pick<Voyage, "getSnapshot">;
  bus: { on(event: string, cb: (payload: unknown) => void): void };
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  log: (text: string, cls?: string) => void;
  highlightClass: string;
  loreClass: string;
  /** Fires once when the session ends by completion or skip. */
  onFinish?: (paid: boolean) => void;
}

export interface MentorTutorial {
  enable(options?: { force?: boolean }): void;
  disable(): void;
  resetSeen(): void;
  applyLocks(): void;
  boardVisible(missionId: string, snap: SaveState): boolean;
}

export function createMentorTutorial(deps: MentorDeps): MentorTutorial {
  const { voyage, storage } = deps;
  let active = false;
  let finished = false;
  let index = 0;
  let base: SaveState = voyage.getSnapshot();
  let lastReaction: string | null = null;
  let highlighted: HTMLElement[] = [];
  let wired = false;

  function panelEl(): HTMLElement | null {
    return document.getElementById("mentor-panel");
  }
  function seenDone(): boolean {
    try {
      const seen = voyage.getSnapshot().seenCutscenes ?? [];
      return seen.includes("corvus-tutorial:wp5") || seen.includes("wp5");
    } catch {
      return false;
    }
  }
  function isSeen(): boolean {
    try {
      return storage.getItem(MENTOR_SEEN_KEY) === "1" || seenDone();
    } catch {
      return seenDone();
    }
  }
  function markSeen(): void {
    try {
      storage.setItem(MENTOR_SEEN_KEY, "1");
    } catch {
      // Keep the in-memory finished state when storage is unavailable.
    }
  }
  function clearHighlight(): void {
    for (const el of highlighted) el.classList.remove(deps.highlightClass);
    highlighted = [];
  }
  function stepTargets(): HTMLElement[] {
    const sels = MENTOR_STEPS[index]?.targets ?? [];
    const out: HTMLElement[] = [];
    for (const sel of sels) out.push(...document.querySelectorAll<HTMLElement>(sel));
    return out;
  }
  function applyHighlight(retries = 10): void {
    clearHighlight();
    const targets = stepTargets();
    const target = targets.find((el) => !(el as HTMLButtonElement).disabled);
    if (!target) {
      // Menus render after the phase event that advanced the step; retry briefly.
      if (retries > 0 && (MENTOR_STEPS[index]?.targets.length ?? 0) > 0)
        window.setTimeout(() => applyHighlight(retries - 1), 50);
      return;
    }
    for (const el of targets) el.classList.add(deps.highlightClass);
    highlighted = targets;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }
  const LOCKED_ATTR = "data-tutorial-locked";
  function unlockAll(): void {
    document.querySelectorAll(`[${LOCKED_ATTR}]`).forEach((el) => {
      el.removeAttribute(LOCKED_ATTR);
      el.removeAttribute("inert");
    });
  }
  // Lock every off-path control with inert, never disabled: inert leaves the
  // renderer's own disabled affordability state untouched underneath, and
  // removing the mark restores exactly that state. Re-run after every render.
  function applyLocks(): void {
    if (!active || finished) return;
    unlockAll();
    const sels = MENTOR_STEPS[index]?.targets ?? [];
    const scope = document.querySelectorAll<HTMLElement>(
      '#game-container button, #game-container select, #game-container input, #game-container [role="button"]',
    );
    scope.forEach((el) => {
      if (el.closest("#mentor-panel")) return;
      if (sels.some((sel) => el.matches(sel))) return;
      el.setAttribute("inert", "");
      el.setAttribute(LOCKED_ATTR, "1");
    });
    if (document.activeElement === document.body) {
      const target = stepTargets().find(
        (el) => !el.hasAttribute("inert") && !(el as HTMLButtonElement).disabled,
      );
      target?.focus({ preventScroll: true });
    }
  }
  function render(): void {
    const panel = panelEl();
    const def = MENTOR_STEPS[index];
    if (!panel || !def) return;
    const req = document.getElementById("mentor-request");
    const react = document.getElementById("mentor-reaction");
    const step = document.getElementById("mentor-step");
    const skip = document.getElementById("mentor-skip") as HTMLButtonElement | null;
    if (req) req.textContent = def.request;
    if (react) {
      react.hidden = !lastReaction;
      react.textContent = lastReaction ?? "";
    }
    if (step) step.textContent = `Step ${index + 1} of ${MENTOR_STEPS.length}`;
    if (skip) skip.hidden = false;
  }
  function finish(paid: boolean, bought = false): void {
    finished = true;
    active = false;
    markSeen();
    clearHighlight();
    unlockAll();
    const panel = panelEl();
    const req = document.getElementById("mentor-request");
    const react = document.getElementById("mentor-reaction");
    const step = document.getElementById("mentor-step");
    const skip = document.getElementById("mentor-skip") as HTMLButtonElement | null;
    if (panel) panel.hidden = false;
    if (req) {
      req.textContent = paid
        ? "The spires of the Sanctuary. My ticket is stamped, and my business with this soot-stained cab is concluded. Delivered intact, Conductor."
        : "The escort window has closed, Conductor. The rails ahead are unwatched — survey, act, improve, jump.";
    }
    if (react) {
      react.hidden = !paid;
      react.textContent = paid
        ? bought
          ? "Steering secured. The rails are yours, Conductor."
          : `The Astrolabe waits at any depot — ${ASTRO.cost} Flux buys it. Without it, you cannot steer when the rails split.`
        : "";
    }
    if (step) step.textContent = "Tutorial complete";
    if (skip) skip.hidden = true;
    deps.onFinish?.(paid);
    window.setTimeout(() => {
      if (panel) panel.hidden = true;
    }, 8000);
  }
  function evaluate(): void {
    if (!active || finished) return;
    const snap = voyage.getSnapshot();
    let advanced = false;
    while (index < MENTOR_STEPS.length) {
      const def = MENTOR_STEPS[index] as MentorStep;
      if (def.done(snap, base)) {
        lastReaction = def.react;
        index += 1;
        base = snap;
        advanced = true;
        continue;
      }
      break;
    }
    if (index >= MENTOR_STEPS.length) {
      finish(
        (snap.completedMissions ?? []).includes(ESCORT_MISSION_ID),
        snap.module === ASTRO.name,
      );
      return;
    }
    if (advanced) render();
    applyHighlight();
    applyLocks();
  }
  function skip(): void {
    finished = true;
    active = false;
    markSeen();
    clearHighlight();
    unlockAll();
    const panel = panelEl();
    if (panel) panel.hidden = true;
    deps.log("Corvus settles into silence. The voyage is yours.", deps.loreClass);
    deps.onFinish?.(false);
  }

  return {
    enable(options?: { force?: boolean }) {
      if (!options?.force && isSeen()) return;
      const snap = voyage.getSnapshot();
      index = 0;
      base = snap;
      lastReaction = null;
      active = true;
      finished = false;
      const panel = panelEl();
      if (panel) panel.hidden = false;
      if (!wired) {
        wired = true;
        const onEvent = (): void => evaluate();
        deps.bus.on("onEnter", onEvent);
        deps.bus.on("afterAction", onEvent);
        deps.bus.on("afterJump", onEvent);
        deps.bus.on("afterMission", onEvent);
        document.getElementById("mentor-skip")?.addEventListener("click", skip);
      }
      render();
      evaluate();
    },
    disable() {
      active = false;
      clearHighlight();
      unlockAll();
      const panel = panelEl();
      if (panel) panel.hidden = true;
    },
    applyLocks,
    resetSeen() {
      try {
        storage.removeItem(MENTOR_SEEN_KEY);
      } catch {
        // Ignore unavailable storage.
      }
    },
    boardVisible(missionId: string, snap: SaveState): boolean {
      if (!active || finished) return true;
      if (snap.jumpCount > 1) return missionId !== ESCORT_MISSION_ID;
      return missionId === ESCORT_MISSION_ID;
    },
  };
}
