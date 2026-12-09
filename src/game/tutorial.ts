// Tutorial bootstrap: enable/disable the optional corvus-tutorial plugin for new games.
import type { PluginHost } from "./host";
import { GAME_DATA } from "./data";
import { pluginSettings } from "./pluginSettings";
import type { PluginRegistry } from "./pluginRegistry";
import { fetchVerifiedPluginZip } from "./pluginRegistry";
import type { Voyage } from "./voyage";
import type { SaveState } from "./types";

export const TUTORIAL_PLUGIN_ID = "corvus-tutorial";
export const TUTORIAL_CHOICE_KEY = "rift.tutorial.next-game";

/** First run shows the tutorial; after a completed voyage it defaults off. */
export function tutorialDefaultEnabled(voyages: number): boolean {
  return voyages <= 0;
}

export interface TutorialDeps {
  host: Pick<PluginHost, "isPluginActive" | "loadZip" | "waitUntilReady" | "disable">;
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
  setTutorialForNewGame(enabled: boolean): Promise<void>;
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

  const setTutorialForNewGame = async (enabled: boolean): Promise<void> => {
    await bundledPluginsReady();
    const enabledPlugins = new Set(pluginSettings.enabled);
    if (enabled) {
      if (!host.isPluginActive(TUTORIAL_PLUGIN_ID)) {
        const manifest = await host.loadZip(await fetchZip());
        if (manifest.id !== TUTORIAL_PLUGIN_ID) throw new Error("invalid tutorial plugin package");
      }
      await host.waitUntilReady(TUTORIAL_PLUGIN_ID);
      if (!host.isPluginActive(TUTORIAL_PLUGIN_ID))
        throw new Error("tutorial plugin failed to start");
      enabledPlugins.add(TUTORIAL_PLUGIN_ID);
    } else {
      host.disable(TUTORIAL_PLUGIN_ID, "tutorial-disabled");
      enabledPlugins.delete(TUTORIAL_PLUGIN_ID);
    }
    await pluginSettings.setAll([...enabledPlugins]);
    refresh();
  };

  return { setTutorialForNewGame };
}

/**
 * Corvus, the mentor: one request at a time in a fixed panel, the single
 * correct control highlighted, each step gated by the real action that
 * teaches it. Steps carry a waypoint window — jump past it and the step
 * expires instead of trapping the player. The escort contract is the spine:
 * accepting it is step 3, its payout at the Sanctuary hub ends the tutorial.
 */
export const MENTOR_SEEN_KEY = "rift.tutorial.mentor.seen";
const ESCORT_MISSION_ID = "corvus-tutorial:escort-corvus";

interface MentorStep {
  request: string;
  react: string;
  target?: string;
  windowEnd: number;
  done: (s: SaveState, base: SaveState) => boolean;
}

const MENTOR_STEPS: MentorStep[] = [
  {
    request:
      "The Crucible needs Fuel, Conductor. Watch the gauges, or the cold between Realms will crack the Train. Survey this hub first.",
    react:
      "Hardly inspiring. The board and depot stand open — we need supplies before the next jump.",
    target: "#btn-explore",
    windowEnd: 1,
    done: (s) => s.isSurveyed,
  },
  {
    request:
      "Now the Mission Board. My escort card is pinned there — seven stops of road, pay at the Sanctuary.",
    react: "Corvus taps the board. There — Escort Master Corvus, free to take.",
    target: '[data-act-id="hub_mission"]',
    windowEnd: 1,
    done: (s) => s.phase === GAME_DATA.phases.mission_board,
  },
  {
    request:
      "Take my card. Three stops walk themselves — salvage, salvage, the wilds — then the hub pays us both.",
    react: "Corvus seals it with a bow. Contract ours; the road decides the rest.",
    target: `[data-mission-id="${ESCORT_MISSION_ID}"]`,
    windowEnd: 1,
    done: (s) => s.mission?.id === ESCORT_MISSION_ID,
  },
  {
    request:
      "Do make haste. When your Energy runs out, only a Rift Jump will refill it — and this one costs Fuel.",
    react: "Corvus braces as the rails split. Energy returns with the landing.",
    target: "#btn-travel",
    windowEnd: 1,
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    request: "New realm, same law: survey before you spend. One Energy to see, then act.",
    react: "Smell that stench? The air is thick with Flux. Do not try to take everything at once.",
    target: "#btn-explore",
    windowEnd: 2,
    done: (s) => s.isSurveyed,
  },
  {
    request:
      "Ignorance is rampant in this cab. Siphon the vapors for Fuel, or harvest crystals for Flux to spend on improvements. Do not leave a Sector Node empty-handed.",
    react: "Corvus counts the take. The road onward is bought.",
    target: '[data-act-id="res_siphon"]',
    windowEnd: 2,
    done: (s, base) => s.fuel > base.fuel || s.flux > base.flux,
  },
  {
    request: "Stop worked, bunkers counted. Jump again — salvage country once more.",
    react: "Corvus rides quiet through the jump. One wild crossing left.",
    target: "#btn-travel",
    windowEnd: 2,
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    request:
      "Listen to that rattling rod. If you want this Train to last, improve her while we idle — a stronger engine gives more Energy but makes each jump cost more Fuel; better weapons survive the wilds ahead.",
    react:
      "Do not speak of stealth to a predator of the deep void. Their crystals give Fuel and Flux. Hesitate, and they will tear up the Hull.",
    target: "#btn-travel",
    windowEnd: 3,
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    request:
      "Last jump of the escort. The Sanctuary hub pays on arrival — steel yourself, then go.",
    react: "Corvus gathers his veil. Home ground, at last.",
    target: "#btn-travel",
    windowEnd: 4,
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
];

export interface MentorDeps {
  voyage: Pick<Voyage, "getSnapshot">;
  bus: { on(event: string, cb: (payload: unknown) => void): void };
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  log: (text: string, cls?: string) => void;
  highlightClass: string;
  loreClass: string;
}

export interface MentorTutorial {
  enable(): void;
  disable(): void;
  resetSeen(): void;
  boardVisible(missionId: string, snap: SaveState): boolean;
}

export function createMentorTutorial(deps: MentorDeps): MentorTutorial {
  const { voyage, storage } = deps;
  let active = false;
  let finished = false;
  let index = 0;
  let base: SaveState = voyage.getSnapshot();
  let lastReaction: string | null = null;
  let highlighted: HTMLElement | null = null;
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
    highlighted?.classList.remove(deps.highlightClass);
    highlighted = null;
  }
  function applyHighlight(retries = 10): void {
    clearHighlight();
    const targetSel = MENTOR_STEPS[index]?.target;
    if (!targetSel) return;
    const target = document.querySelector<HTMLElement>(targetSel);
    if (!target || (target as HTMLButtonElement).disabled) {
      // Menus render after the phase event that advanced the step; retry briefly.
      if (retries > 0) window.setTimeout(() => applyHighlight(retries - 1), 50);
      return;
    }
    target.classList.add(deps.highlightClass);
    highlighted = target;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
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
    if (skip) skip.hidden = index !== 0;
  }
  function finish(paid: boolean): void {
    finished = true;
    active = false;
    markSeen();
    clearHighlight();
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
        ? "Take this final counsel, for the void beyond this Mission Hub has no mercy for the blind. Visit the depot master and buy an Astrolabe. Without it, you cannot steer when the rails split."
        : "";
    }
    if (step) step.textContent = "Tutorial complete";
    if (skip) skip.hidden = true;
    window.setTimeout(() => {
      if (panel) panel.hidden = true;
    }, 8000);
  }
  function evaluate(): void {
    if (!active || finished) return;
    const snap = voyage.getSnapshot();
    if ((snap.completedMissions ?? []).includes(ESCORT_MISSION_ID)) {
      finish(true);
      return;
    }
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
      if (snap.jumpCount > def.windowEnd) {
        index += 1;
        base = snap;
        advanced = true;
        continue;
      }
      break;
    }
    if (index >= MENTOR_STEPS.length) {
      finish(false);
      return;
    }
    if (advanced) render();
    applyHighlight();
  }
  function skip(): void {
    finished = true;
    active = false;
    markSeen();
    clearHighlight();
    const panel = panelEl();
    if (panel) panel.hidden = true;
    deps.log("Corvus settles into silence. The voyage is yours.", deps.loreClass);
  }

  return {
    enable() {
      if (isSeen()) return;
      const snap = voyage.getSnapshot();
      index = MENTOR_STEPS.findIndex((def) => snap.jumpCount <= def.windowEnd);
      if (index < 0) {
        finish(false);
        return;
      }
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
      const panel = panelEl();
      if (panel) panel.hidden = true;
    },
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
