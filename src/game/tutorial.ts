// Tutorial bootstrap: load the standalone corvus-tutorial plugin on demand.
// Membership is never persisted into the normal enabled set: the plugin mounts
// for the tutorial session only and stays out of ordinary voyages.
import type { PluginSession } from "./pluginSession";
import type { PluginRegistry } from "./pluginRegistry";
import { fetchVerifiedPluginZip } from "./pluginRegistry";
import type { Voyage } from "./voyage";
import type { GameData, GamePhaseNames, SaveState, YardItem } from "./types";

export const TUTORIAL_PLUGIN_ID = "corvus-tutorial";

export interface TutorialDeps {
  /** Session membership: the tutorial attaches for this session only. */
  session: Pick<PluginSession, "attach" | "detach" | "isRunning">;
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
  /** Remove the session-only tutorial member (cancel, failure or voyage end). */
  detachTutorialPlugin(reason: string): Promise<void>;
}

export function createTutorial(deps: TutorialDeps): TutorialModule {
  const { session, bundledPluginsReady, refresh } = deps;
  const fetchZip =
    deps.fetchZip ??
    (async () => {
      const entry = deps.getRegistry().plugins.find((plugin) => plugin.id === TUTORIAL_PLUGIN_ID);
      if (!entry) throw new Error(`tutorial plugin missing from registry: ${TUTORIAL_PLUGIN_ID}`);
      return fetchVerifiedPluginZip(entry, deps.getRegistryUrl());
    });

  const loadTutorialPlugin = async (): Promise<void> => {
    await bundledPluginsReady();
    if (!session.isRunning(TUTORIAL_PLUGIN_ID)) {
      await session.attach(TUTORIAL_PLUGIN_ID, await fetchZip(), { persist: false });
    }
    refresh();
  };

  const detachTutorialPlugin = async (reason: string): Promise<void> => {
    await session.detach(TUTORIAL_PLUGIN_ID, reason);
    refresh();
  };

  return { loadTutorialPlugin, detachTutorialPlugin };
}

/**
 * Corvus, the mentor: one request at a time in a fixed panel, the correct
 * control highlighted and every off-path control locked, each step gated by
 * the real action that teaches it. The escort contract is the spine:
 * accepting it is step 3, and its payout at the Sanctuary hub funds the
 * Astrolabe purchase that closes the tutorial.
 */
export const MENTOR_SEEN_KEY = "rift.tutorial.mentor.seen";
const ESCORT_MISSION_ID = "corvus-tutorial:escort-corvus";

/** Content slices the mentor steps read; supplied by main.ts from the content graph. */
interface MentorContent {
  astro: YardItem;
  phases: GamePhaseNames;
}

interface MentorStep {
  request: string;
  react: string;
  targets: string[];
  done: (s: SaveState, base: SaveState) => boolean;
}

// Locked route: siphon at both salvage stops keeps the four-jump Fuel budget
// (start 10, 2 per jump at tier 0, +5 per siphon). The escort pays exactly the
// Astrolabe's 10 Flux, so the final buy step is always reachable.
function mentorSteps({ astro, phases }: MentorContent): MentorStep[] {
  return [
    {
      request:
        "The Crucible needs Fuel, Conductor. Keep an eye on the gauges. Look around this Mission Hub first.",
      react: "The board and depot are open. We need supplies before the next Rift Jump.",
      targets: ["#btn-explore"],
      done: (s) => s.isSurveyed,
    },
    {
      request:
        "Now open the Mission Board. My escort card is pinned there: three stops, paid at the Sanctuary.",
      react: "Corvus points to his card. Escort Master Corvus costs no Fuel.",
      targets: ['[data-act-id="hub_mission"]'],
      done: (s) => s.phase === phases.mission_board,
    },
    {
      request:
        "Accept my contract. Two Supply Site stops, then one Wilds stop. The Mission Hub pays when we arrive.",
      react: "Corvus stamps the contract. Our route is set.",
      targets: [`[data-mission-id="${ESCORT_MISSION_ID}"]`],
      done: (s) => s.mission?.id === ESCORT_MISSION_ID,
    },
    {
      request: "Make the Rift Jump. It costs Fuel, and Energy refills when you land.",
      react: "Corvus braces as the Train jumps. Energy refills on landing.",
      targets: ["#btn-travel"],
      done: (s, base) => s.jumpCount > base.jumpCount,
    },
    {
      request: "New Realm. Survey it first: 1 Energy shows what you can do here.",
      react: "These vapors can become Fuel, and the rock holds Flux. Choose what you need.",
      targets: ["#btn-explore"],
      done: (s) => s.isSurveyed,
    },
    {
      request: "Siphon the vapors for Fuel. We will need it for the next Rift Jump.",
      react: "Corvus counts the Fuel. We can afford the next Rift Jump.",
      targets: ['[data-act-id="res_siphon"]'],
      done: (s, base) => s.fuel > base.fuel,
    },
    {
      request: "Fuel secured. Make the next Rift Jump to another Supply Site.",
      react: "Corvus keeps watch during the Rift Jump.",
      targets: ["#btn-travel"],
      done: (s, base) => s.jumpCount > base.jumpCount,
    },
    {
      request: "Another Realm. Survey before you spend Energy.",
      react:
        "This Supply Site has vapors for Fuel and Flux in the rock. Spend Energy on what you need.",
      targets: ["#btn-explore"],
      done: (s) => s.isSurveyed,
    },
    {
      request: "Siphon the vapors again. The Rift Jumps ahead are long.",
      react: "Corvus counts the Fuel. We can afford the next Rift Jump.",
      targets: ['[data-act-id="res_siphon"]'],
      done: (s, base) => s.fuel > base.fuel,
    },
    {
      request: "Wilds ahead. Keep course and make the next Rift Jump.",
      react: "Corvus rides in silence through the Rift Jump.",
      targets: ["#btn-travel"],
      done: (s, base) => s.jumpCount > base.jumpCount,
    },
    {
      request: "Wilds. Survey the Realm before the last Rift Jump: 1 Energy shows what is here.",
      react: "Corvus studies the Wilds. The last Rift Jump waits.",
      targets: ["#btn-explore"],
      done: (s) => s.isSurveyed,
    },
    {
      request:
        "Last Rift Jump of the escort. The Sanctuary Mission Hub pays on arrival. This Hub comes early; after it, every tenth Waypoint brings the next Mission Hub.",
      react: "Corvus folds his veil as the Sanctuary comes into view.",
      targets: ["#btn-travel"],
      done: (s, base) => s.jumpCount > base.jumpCount,
    },
    {
      request: "Sanctuary at last. Look around the Mission Hub, then visit the depot.",
      react: "The depot stands open. Modules next.",
      targets: ["#btn-explore"],
      done: (s) => s.isSurveyed,
    },
    {
      request: "Visit the depot.",
      react: "The depot is open. Browse the Modules.",
      targets: ['[data-act-id="hub_yard"]'],
      done: (s) => s.phase === phases.yard_root,
    },
    {
      request: "Browse Modules.",
      react: "The Astrolabe lets you choose a Realm when the rails split.",
      targets: ['[data-act-id="hub_yard_module"]'],
      done: (s) => s.phase === phases.yard_category,
    },
    {
      request: "Buy the Astrolabe.",
      react: "The Astrolabe is installed.",
      targets: ['[data-yard-id="astro"]'],
      done: (s) => s.modules.includes(astro.name),
    },
  ];
}

export interface MentorDeps {
  voyage: Pick<Voyage, "getSnapshot">;
  bus: { on(event: string, cb: (payload: unknown) => void): void };
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  highlightClass: string;
  /** Yard and phase content the steps reference; main.ts passes them from the content graph. */
  content: Pick<GameData, "yard" | "phases">;
  /** Fires once when the tutorial session completes. */
  onFinish?: () => void;
}

export interface MentorTutorial {
  enable(options?: { force?: boolean }): void;
  disable(): void;
  applyLocks(): void;
  boardVisible(missionId: string, snap: SaveState): boolean;
}

export function createMentorTutorial(deps: MentorDeps): MentorTutorial {
  const { voyage, storage } = deps;
  const astro = deps.content.yard.astro;
  if (!astro) throw new Error("yard astro missing from content");
  const steps = mentorSteps({ astro, phases: deps.content.phases });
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
  function guardUnload(event: BeforeUnloadEvent): void {
    if (!active || finished) return;
    event.preventDefault();
    event.returnValue = "";
  }
  function clearHighlight(): void {
    for (const el of highlighted) el.classList.remove(deps.highlightClass);
    highlighted = [];
  }
  function stepTargets(): HTMLElement[] {
    const sels = steps[index]?.targets ?? [];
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
      if (retries > 0 && (steps[index]?.targets.length ?? 0) > 0)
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
    const sels = steps[index]?.targets ?? [];
    const scope = document.querySelectorAll<HTMLElement>(
      '#game-container button, #game-container select, #game-container input, #game-container [role="button"]',
    );
    scope.forEach((el) => {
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
    const def = steps[index];
    if (!panel || !def) return;
    const req = document.getElementById("mentor-request");
    const react = document.getElementById("mentor-reaction");
    const step = document.getElementById("mentor-step");
    if (req) req.textContent = def.request;
    if (react) {
      react.hidden = !lastReaction;
      react.textContent = lastReaction ?? "";
    }
    if (step) step.textContent = `Step ${index + 1} of ${steps.length}`;
  }
  function finish(): void {
    finished = true;
    active = false;
    window.removeEventListener("beforeunload", guardUnload);
    markSeen();
    clearHighlight();
    unlockAll();
    const panel = panelEl();
    const req = document.getElementById("mentor-request");
    const react = document.getElementById("mentor-reaction");
    const step = document.getElementById("mentor-step");
    if (panel) panel.hidden = false;
    if (req) {
      req.textContent =
        "The Sanctuary. My ticket is stamped and our contract is complete. You brought me here intact, Conductor.";
    }
    if (react) {
      react.hidden = false;
      react.textContent = "The Astrolabe is installed. The rails are yours, Conductor.";
    }
    if (step) step.textContent = "Tutorial complete";
    deps.onFinish?.();
    window.setTimeout(() => {
      if (panel) panel.hidden = true;
    }, 8000);
  }
  function evaluate(): void {
    if (!active || finished) return;
    const snap = voyage.getSnapshot();
    let advanced = false;
    while (index < steps.length) {
      const def = steps[index] as MentorStep;
      if (def.done(snap, base)) {
        lastReaction = def.react;
        index += 1;
        base = snap;
        advanced = true;
        continue;
      }
      break;
    }
    if (index >= steps.length) {
      finish();
      return;
    }
    if (advanced) render();
    applyHighlight();
    applyLocks();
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
      window.addEventListener("beforeunload", guardUnload);
      const panel = panelEl();
      if (panel) panel.hidden = false;
      if (!wired) {
        wired = true;
        const onEvent = (): void => evaluate();
        deps.bus.on("onEnter", onEvent);
        deps.bus.on("afterAction", onEvent);
        deps.bus.on("afterJump", onEvent);
        deps.bus.on("afterMission", onEvent);
      }
      render();
      evaluate();
    },
    disable() {
      active = false;
      window.removeEventListener("beforeunload", guardUnload);
      clearHighlight();
      unlockAll();
      const panel = panelEl();
      if (panel) panel.hidden = true;
    },
    applyLocks,
    boardVisible(missionId: string, snap: SaveState): boolean {
      if (!active || finished) return true;
      if (snap.jumpCount > 1) return missionId !== ESCORT_MISSION_ID;
      return missionId === ESCORT_MISSION_ID;
    },
  };
}
