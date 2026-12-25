import "./style.css";
import { buildGameData } from "./game/data";
import { HUD_GLOSSARY } from "./game/hudGlossary.generated";
import { isOwnedBy, parsePluginKey, pluginKey } from "./game/pluginKey";
import { Registry } from "./game/registry";
import { ConduitDeck } from "./game/conduit";
import { Voyage } from "./game/voyage";
import { resolveForgeQuote, resolveSurveyQuote, resolveTravelQuote } from "./game/actionQuote";
import { blockedGrantPhases, PluginHost } from "./game/host";
import type { HostDeps } from "./game/workerProtocol";
import { SaveSystem } from "./game/save";
import { devLog } from "./game/devLog";
import { readRecords, recordVoyage } from "./game/records";
import { EngineService } from "./game/engine";
import type { EngineDeps } from "./game/engine";
import { ART_RESIZE_DEBOUNCE_MS } from "./game/policy";
import { PhaseMachine } from "./game/phaseMachine";
import { SoundFXService } from "./game/audio";
import { DifficultyModule } from "./game/difficulty";
import type { AmbientMode, DifficultyId, DifficultyPreset, SaveState } from "./game/types";
import { isDifficultyId } from "./game/types";
import { DEFAULT_DIFFICULTY_ID } from "./game/types";
import { createNav } from "./ui/nav";
import { createMenu } from "./ui/menu";
import { chooseOutfitRemoval } from "./ui/outfitDialog";
import { getTabs, onScrollToPane, onSyncTabs, tabIds } from "./ui/tabs";
import { el, btn } from "./ui/dom";
import { describeDifficulty } from "./ui/difficulty";
import { focusFirstEnabled } from "./ui/focus";
import { createMentorTutorial, createTutorial, TUTORIAL_PLUGIN_ID } from "./game/tutorial";
import { DioramaPipelineService } from "./game/art";
import type { ArtBridgeHandle, ArtDeps } from "./game/art";
import { TransitionFXService } from "./game/fx";
import { CutsceneEngine } from "./game/cutscene";
import { StorylineService } from "./game/storyline";
import type { StoryEvent } from "./game/storyline";
import { RiftMotionService } from "./game/motion";
import { createRender } from "./ui/render";
import type { ChapterSummary, JournalPage } from "./game/requests";
import { mountPluginCrates, mountPluginsPanel } from "./ui/panels";
import { loadPluginRegistry } from "./game/pluginRegistry";
import type { PluginRegistry } from "./game/pluginRegistry";
import { PluginSession } from "./game/pluginSession";

// Composition root: one content graph feeds every service below.
const content = buildGameData();

// Renderers bound to the shipped content; call sites stay unchanged.
const {
  appendLog,
  renderActionButtons,
  renderBrief,
  renderJournal,
  renderForge,
  renderVitals,
  renderWreck,
} = createRender(content);

const bus = {
  listeners: new Map<string, Set<(payload: unknown) => void>>(),
  on(event: string, cb: (payload: unknown) => void): void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(cb);
    this.listeners.set(event, set);
  },
  emit(event: string, payload: unknown): void {
    for (const cb of this.listeners.get(event) ?? []) cb(payload);
  },
};

let cutscene!: CutsceneEngine;
let storylineService: StorylineService | undefined;
let bundledPluginsReady: Promise<string[]> = Promise.resolve([]);
let refreshPluginsPanel = (): void => {};
// Plugin cargo is fixed once a voyage starts; the registry is loaded at boot.
let voyageActive = false;
const PURGE_CONFIRM_TEXT = "Purge the archived voyage and depart anew?";
let pluginRegistryRef: PluginRegistry = { version: 1 as const, plugins: [] };
const pluginHooks = {
  onLog: (m: string) => appendLog(m, content.dom.classes.logSystem),
  isLocked: () => voyageActive,
};

/** Title screen and departure manifest are mutually exclusive. */
function showDeparture(visible: boolean): void {
  const departure = el("departure-screen");
  const start = el("start-screen");
  if (departure) departure.hidden = !visible;
  if (start) start.style.display = visible ? "none" : "";
  if (!visible) {
    btn("btn-new-game")?.focus();
    return;
  }
  // Every departure starts at the top, on the difficulty choice.
  setDeparturePane("difficulty");
  if (departure) departure.scrollTop = 0;
  const checked = difficultyGrid?.querySelector<HTMLInputElement>(
    'input[name="difficulty"]:checked',
  );
  if (checked) checked.focus();
  else btn("btn-depart")?.focus();
}

function renderStoryJournal(): void {
  const hostEl = el("story-journal");
  if (!hostEl || !storylineService) return;
  hostEl.replaceChildren();
  const entries = storylineService.journal();
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.textContent = "Stories installed by active plugins appear here.";
    hostEl.appendChild(empty);
    return;
  }
  for (const entry of entries) {
    const section = document.createElement("section");
    section.className = "story-journal-entry";
    const title = document.createElement("h4");
    title.textContent = entry.title;
    const description = document.createElement("p");
    description.textContent = entry.description;
    const status = document.createElement("p");
    status.className = `story-journal-status story-${entry.status}`;
    status.textContent =
      entry.status === "complete"
        ? "Complete"
        : entry.status === "active"
          ? "In progress"
          : "Waiting for signal";
    section.append(title, description, status);
    if (entry.step) {
      const step = document.createElement("p");
      step.textContent = `Next: ${entry.step}`;
      section.appendChild(step);
    }
    if (entry.trace.length) {
      const list = document.createElement("ol");
      list.className = "story-journal-trace";
      for (const item of entry.trace) {
        const row = document.createElement("li");
        row.textContent = `${item.actor} ${item.verb} ${item.target}: ${item.outcome} — ${item.choiceLabel}`;
        list.appendChild(row);
      }
      section.appendChild(list);
    }
    hostEl.appendChild(section);
  }
}

const registry = Registry.from(content);

// One difficulty module for the whole app: the departure board, the Voyage and
// the wreck screen all read the same resolved rules.
const difficulty = new DifficultyModule({
  presets: content.difficulties,
  config: content.config,
  baselineSectorPoolCounts: content.sectorPoolCounts,
});

const conduit = new ConduitDeck({
  runway: content.runway,
  sectorPoolCounts: content.sectorPoolCounts,
  waypointHubInterval: content.config.WAYPOINT_HUB_INTERVAL,
  adjectives: content.procedural.adjectives,
  nouns: content.procedural.nouns,
  random: () => Math.random(),
  getExtraNodeIds: () => registry.listNodeIds().filter((id) => parsePluginKey(id) !== null),
  getNodeLabel: (id) => registry.getNode(id)?.label ?? content.nodes[id]?.label,
});
conduit.init();

const voyage = new Voyage(registry, content.config, conduit, difficulty, undefined, {
  random: () => Math.random(),
  onMission: (mission) => bus.emit("afterMission", { missionId: mission.id, label: mission.label }),
  onMissionComplete: (mission) =>
    bus.emit("afterMissionComplete", {
      missionId: mission.id,
      label: mission.label,
      rewardFlux: mission.rewardFlux,
      rewardRep: mission.rewardRep,
    }),
});

const storylines = {
  register: (pluginId: string, def: unknown): void => {
    if (!storylineService) throw new Error("storyline service unavailable");
    storylineService.register(pluginId, def);
  },
  removePlugin: (pluginId: string): void => {
    storylineService?.removePlugin(pluginId);
    cutscene.cancelPluginScenes(pluginId);
  },
};

const hostDeps: HostDeps = {
  voyage: {
    getSnapshot: () => voyage.getSnapshot(),
    getQuote: (id) => voyage.getQuote(id),
    executeQuote: (quote) => voyage.settleQuote(quote),
    exploreNode: () => voyage.exploreNode(),
    desperateScavenge: () => voyage.desperateScavenge(),
    adjustResource: (resource, amount) => voyage.adjustResource(resource, amount),
  },
  registry: {
    registerAction: (pluginId, def) => registry.registerAction(pluginKey(pluginId, def.id), def),
    registerNode: (pluginId, def) => {
      const id = pluginKey(pluginId, def.id);
      registry.registerNode(id, {
        ...def,
        id,
        actions: def.actions.map((actionId) => pluginKey(pluginId, actionId)),
      });
    },
    registerCutscene: (pluginId, def) => {
      const id = pluginKey(pluginId, def.id);
      registry.registerCutscene(id, { ...def, id });
    },
    registerMission: (pluginId, def) => {
      const id = pluginKey(pluginId, def.id);
      registry.registerMission(id, { ...def, id });
    },
    getAction: (id) => registry.getAction(id),
    removePlugin: (pluginId) => {
      cutscene.cancelPluginScenes(pluginId);
      for (const id of registry.listActionIds())
        if (isOwnedBy(id, pluginId)) registry.unregisterAction(id);
      for (const id of registry.listNodeIds())
        if (isOwnedBy(id, pluginId)) registry.unregisterNode(id);
      for (const id of registry.listCutsceneIds())
        if (isOwnedBy(id, pluginId)) registry.unregisterCutscene(id);
      for (const id of registry.listMissionIds())
        if (isOwnedBy(id, pluginId)) registry.unregisterMission(id);
      conduit.removePluginNodes(pluginId);
      const phase = voyage.getPhase();
      const terminal = phase === content.phases.dead || phase === content.phases.stranded;
      if (voyage.evictPlugin(pluginId)) {
        if (phase === content.phases.jumping) fx.cancelJumpEffect();
        const idle = content.phases.idle;
        if (!terminal && !cutscene.activeCutscene) {
          const yardCategory = content.phases.yard_category;
          const yardRoot = content.phases.yard_root;
          if (phase === yardCategory) engine.transitionTo(yardRoot);
          if (voyage.getPhase() === yardRoot) engine.transitionTo(content.phases.encounter);
          if (voyage.getPhase() === idle) {
            if (phase === idle) engine.updateUI();
          } else if (!engine.transitionTo(idle)) {
            engine.updateUI();
          }
        } else {
          engine.updateUI();
        }
      }
    },
  },
  storylines,
  log: (msg) => appendLog(msg, content.dom.classes.logSystem),
  events: bus,
  isLocked: () => voyageActive,
  blockedGrantPhases: blockedGrantPhases(content.phases),
  onChange: (id, reason) => session.noteHostStop(id, reason),
};
const host = new PluginHost(hostDeps);
const session = new PluginSession({
  mounter: host,
  registry: () => pluginRegistryRef,
  registryUrl: () => registryUrl,
  log: (msg) => appendLog(msg, content.dom.classes.logSystem),
  restoreHostStorage: (storage) => save.applyHostStorage(storage),
});
const tutorial = createTutorial({
  session,
  bundledPluginsReady: () => bundledPluginsReady,
  refresh: () => refreshPluginsPanel(),
  getRegistry: () => pluginRegistryRef,
  getRegistryUrl: () => registryUrl,
});
const loadTutorialPlugin = tutorial.loadTutorialPlugin;
const detachTutorialPlugin = tutorial.detachTutorialPlugin;
const mentor = createMentorTutorial({
  voyage,
  bus,
  storage: localStorage,
  highlightClass: content.dom.classes.tutorialHighlight,
  content,
  onFinish: () => {
    voyage.setTutorialInProgress(false);
    // Sync write: the tutorial ends between autosave points, and a reload right
    // after "Tutorial complete" must not offer the resume dialog.
    save.save();
    void detachTutorialPlugin("tutorial-complete");
    window.setTimeout(() => storylineService?.start(), 180);
  },
});

const save = new SaveSystem({
  storage: localStorage,
  voyage,
  getEnabledPlugins: () => session.enabledForSave(),
  getHostStorage: () => host.serializeAllStorage(),
  restoreHostStorage: (storage) => {
    host.restoreHostStorage(storage);
  },
  setTimeoutFn: (cb, ms) => window.setTimeout(cb, ms),
  waitForIdle: () => host.whenIdle(),
  log: (msg) => devLog.info("archive", msg),
  warn: (msg, err) => {
    if (err === undefined) devLog.warn("archive", msg);
    else devLog.warn("archive", msg, err);
  },
});

const sound = new SoundFXService({
  config: content.audio,
  getPhase: () => voyage.getPhase(),
  isTerminalPhase: (phase) => phase === content.phases.dead || phase === content.phases.stranded,
  onPrefsChanged: (prefs) => save.saveAudioPrefs(prefs),
});

const artDeps: ArtDeps = {
  createBridge: (): ArtBridgeHandle | null => {
    try {
      let iframe = document.getElementById("art-bridge") as HTMLIFrameElement | null;
      if (!iframe) {
        iframe = document.createElement("iframe");
        iframe.id = "art-bridge";
        iframe.src = "artwork-browser.html?bridge=1";
        iframe.style.display = "none";
        iframe.title = "Artwork bridge";
        document.body.appendChild(iframe);
      }
      const frame = iframe;
      const origin = window.location.origin;
      const ready = new Promise<void>((resolve) => {
        let done = false;
        const finish = (): void => {
          if (!done) {
            done = true;
            resolve();
          }
        };
        frame.addEventListener("load", finish);
        window.setTimeout(finish, 800);
      });
      return {
        ready,
        postMessage: (message) => frame.contentWindow?.postMessage(message, origin),
        subscribeMessage: (handler) =>
          window.addEventListener("message", (event) => {
            if (event.origin !== origin) return;
            if (event.source === frame.contentWindow) handler(event);
          }),
      };
    } catch {
      return null;
    }
  },
  setTimeoutFn: (cb, ms) => window.setTimeout(cb, ms),
  clearTimeoutFn: (id) => window.clearTimeout(id),
  timeoutMs: 8000,
};
const art = new DioramaPipelineService({ ...artDeps, kind: "pixel" });
const vectorArt = new DioramaPipelineService({ ...artDeps, kind: "vector" });

const fx = new TransitionFXService({
  config: content.config,
  themes: {
    getTheme: (id) => registry.getTheme(id),
    getDefaultTheme: () => content.procedural.defaultTheme,
  },
  sound,
  setCssVars: (vars) => {
    for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  },
  vibrate: (pattern) => navigator.vibrate?.(pattern),
  requestFrame: (cb) => window.requestAnimationFrame(cb),
  cancelFrame: (id) => window.cancelAnimationFrame(id),
  reducedMotion: () => reducedMotionQuery.matches,
  now: () => performance.now(),
  random: () => Math.random(),
  setTimeoutFn: (cb, ms) => window.setTimeout(cb, ms),
  getViewportSize: () => ({ width: window.innerWidth, height: window.innerHeight }),
});

const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
const motion = new RiftMotionService({
  reducedMotion: () => reducedMotionQuery.matches,
  now: () => performance.now(),
  requestFrame: (cb) => window.requestAnimationFrame(cb),
  cancelFrame: (id) => window.cancelAnimationFrame(id),
});
let engine!: EngineService;

// Voyage Journal opens on Hub arrival through VoyageHooks.onChapterClose. It
// is a non-terminal dialog on the reused wreck shell: no records, no archive
// clear, no death/lockdown, and storyline events wait until it is dismissed.
let chapterSummaryOpen = false;
let chapterReturnFocus: HTMLElement | null = null;
let pendingChapterSummary: { summary: ChapterSummary; page: JournalPage | undefined } | null = null;
let journalPages: JournalPage[] = [];
let journalIndex = 0;
const pendingStoryEvents: Array<{ event: StoryEvent; payload: unknown }> = [];
const JOURNAL_TURN_CLASSES = ["journal-turn-enter", "journal-turn-next", "journal-turn-prev"];

function chapterFocusTarget(): HTMLElement | null {
  const previous = chapterReturnFocus;
  chapterReturnFocus = null;
  if (
    previous &&
    previous !== document.body &&
    previous.isConnected &&
    !previous.closest("#wreck-screen") &&
    !(previous as HTMLButtonElement).disabled &&
    previous.getClientRects().length > 0
  ) {
    return previous;
  }
  const survey = btn("btn-explore") as HTMLButtonElement | null;
  if (survey && !survey.disabled) return survey;
  return el("location-name");
}

function journalPageFromSummary(summary: ChapterSummary, snap: SaveState): JournalPage {
  const journal = snap.journal ?? [];
  return {
    chapter: (journal[journal.length - 1]?.chapter ?? 0) + 1,
    waypoint: snap.jumpCount,
    realm: snap.dimName,
    difficulty: snap.difficulty,
    problemTag: summary.problemTag,
    stepsTotal: summary.stepsTotal,
    stepsResolved: summary.stepsResolved,
    lastTrait: summary.lastTrait,
    resolved: summary.stepsResolved >= summary.stepsTotal,
  };
}

function sameJournalPage(a: JournalPage, b: JournalPage): boolean {
  return (
    a.chapter === b.chapter &&
    a.waypoint === b.waypoint &&
    a.realm === b.realm &&
    a.difficulty === b.difficulty &&
    a.problemTag === b.problemTag &&
    a.stepsTotal === b.stepsTotal &&
    a.stepsResolved === b.stepsResolved &&
    a.lastTrait === b.lastTrait &&
    a.resolved === b.resolved
  );
}

/** Render the open page and restart its directional page-turn animation. */
function renderJournalPage(direction: "enter" | "next" | "prev"): void {
  const page = journalPages[journalIndex] ?? null;
  renderJournal(page, page ? journalIndex : 0, journalPages.length, difficulty);
  const panel = document.querySelector<HTMLElement>("#wreck-screen .wreck-panel");
  if (!panel) return;
  panel.classList.remove(...JOURNAL_TURN_CLASSES);
  // Reading layout restarts the keyframes when the direction stays the same.
  void panel.offsetWidth;
  panel.classList.add(`journal-turn-${direction}`);
}

function openJournal(pages: JournalPage[], index: number): void {
  const screen = el("wreck-screen");
  if (!screen) return;
  chapterReturnFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  journalPages = pages;
  journalIndex = pages.length === 0 ? -1 : Math.max(0, Math.min(pages.length - 1, index));
  chapterSummaryOpen = true;
  renderJournalPage("enter");
  screen.scrollTop = 0;
  screen.hidden = false;
  el("game-container")?.setAttribute("inert", "");
  btn("btn-new-voyage")?.focus();
}

function flushPendingStoryEvents(): void {
  // Storyline events wait until every queued chapter summary is dismissed so
  // they observe the final journal state in order.
  if (chapterSummaryOpen || pendingChapterSummary) return;
  for (const { event, payload } of pendingStoryEvents.splice(0)) {
    storylineService?.handleEvent(event, payload);
  }
}

function openPendingChapterSummary(): void {
  const pending = pendingChapterSummary;
  if (!pending) return;
  const phase = voyage.getPhase();
  if (phase !== content.phases.idle && phase !== content.phases.encounter) return;
  openChapterSummary(pending.summary, pending.page);
}

function closeChapterSummary(): void {
  if (!chapterSummaryOpen) return;
  chapterSummaryOpen = false;
  journalPages = [];
  journalIndex = 0;
  const screen = el("wreck-screen");
  if (screen) {
    screen.hidden = true;
    screen.querySelector<HTMLElement>(".wreck-panel")?.classList.remove(...JOURNAL_TURN_CLASSES);
  }
  el("game-container")?.removeAttribute("inert");
  syncJournalButton();
  // A summary that arrived while this journal was open (e.g. manually opened
  // during a jump to the Hub) reopens now that the previous dialog closed.
  openPendingChapterSummary();
  if (!chapterSummaryOpen) chapterFocusTarget()?.focus();
  flushPendingStoryEvents();
}

function navigateJournal(delta: -1 | 1): void {
  if (!chapterSummaryOpen || journalPages.length === 0) return;
  const next = Math.max(0, Math.min(journalPages.length - 1, journalIndex + delta));
  if (next === journalIndex) return;
  const direction = next > journalIndex ? "next" : "prev";
  journalIndex = next;
  renderJournalPage(direction);
  const active = document.activeElement;
  if (active instanceof HTMLButtonElement && active.disabled) {
    const other = direction === "next" ? btn("journal-prev") : btn("journal-next");
    const target =
      other instanceof HTMLButtonElement && !other.disabled ? other : btn("btn-new-voyage");
    target?.focus();
  }
}

function openChapterSummary(summary: ChapterSummary, page?: JournalPage): void {
  const phase = voyage.getPhase();
  if (phase === content.phases.dead || phase === content.phases.stranded) {
    pendingChapterSummary = null;
    return;
  }
  const snap = voyage.getSnapshot();
  if (snap.tutorialInProgress) {
    pendingChapterSummary = null;
    return;
  }
  if (phase !== content.phases.idle && phase !== content.phases.encounter) {
    // Arrival fires inside JUMPING (the jump animation's breach callback):
    // hold the summary until the jump finishes and play resumes in IDLE.
    pendingChapterSummary = { summary, page };
    return;
  }
  if (chapterSummaryOpen) {
    // Keep the newest arrival queued instead of dropping it; closeChapterSummary
    // reopens it once the current journal dialog closes.
    pendingChapterSummary = { summary, page };
    return;
  }
  pendingChapterSummary = null;
  const stored = snap.journal ?? [];
  let pages = stored;
  if (page) {
    const last = stored[stored.length - 1];
    if (!last || !sameJournalPage(last, page)) pages = [...stored, page];
  } else {
    // Synthetic one-argument close (tests/plugins): show an ephemeral page only.
    pages = [...stored, journalPageFromSummary(summary, snap)];
  }
  openJournal(pages, pages.length - 1);
}

function openJournalFromButton(): void {
  if (chapterSummaryOpen) return;
  const phase = voyage.getPhase();
  if (phase === content.phases.dead || phase === content.phases.stranded) return;
  const snap = voyage.getSnapshot();
  const pages = snap.journal ?? [];
  // Open even when empty so the control never silently does nothing.
  openJournal(pages, pages.length - 1);
  // The opener is the return point even when the click did not focus it.
  chapterReturnFocus = btn("btn-open-journal");
}

function syncJournalButton(): void {
  const open = btn("btn-open-journal") as HTMLButtonElement | null;
  if (!open) return;
  open.textContent = content.text.journalOpen;
  open.disabled = false;
}

function trapChapterTab(event: KeyboardEvent): void {
  const screen = el("wreck-screen");
  if (!screen) return;
  const focusables = Array.from(
    screen.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((node) => node.getClientRects().length > 0);
  if (focusables.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  const active = document.activeElement;
  if (!screen.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

cutscene = new CutsceneEngine({
  registry,
  voyage,
  transitionTo: (phase) => engine.transitionTo(phase),
  log: (text, cls) => appendLog(text, cls ?? content.dom.classes.logSystem),
  sound,
  refs: {
    get: (key: string) => {
      const id = content.dom.ids[key];
      return id ? document.getElementById(id) : null;
    },
    getActiveElement: () => document.activeElement,
  },
  formatProgress: content.text.formatCutsceneProgress,
  formatChainLine: content.text.formatChainLine,
  logLoreClass: content.dom.classes.logLore,
  dialoguePhase: content.phases.dialogue,
  idlePhase: content.phases.idle,
});

storylineService = new StorylineService(
  voyage,
  {
    show: (scene, choose) => cutscene.playStory(scene, choose),
    changed: renderStoryJournal,
    save: () => void save.saveAsync(),
  },
  content.text,
);
for (const event of [
  "afterAction",
  "afterJump",
  "afterMission",
  "afterMissionComplete",
  "onEnter",
] as StoryEvent[]) {
  bus.on(event, (payload) => {
    const handle = (): void => {
      if (chapterSummaryOpen || pendingChapterSummary) {
        pendingStoryEvents.push({ event, payload });
        return;
      }
      storylineService?.handleEvent(event, payload);
    };
    if (event === "onEnter") window.setTimeout(handle, 0);
    else handle();
  });
}

const nav = createNav({
  motion,
  conduit,
  finalizeJump: (dimId, dimName) => engine.finalizeJump(dimId, dimName),
  registry,
});
const { setChoices, resetNav } = nav;
reducedMotionQuery.addEventListener?.("change", () => nav.handleReducedMotionChange());
const nodeDeps = {
  getNode: (id: string) => registry.getNode(id) ?? content.nodes[id],
};
const syncUI = (): void => {
  const s = voyage.getSnapshot();
  const perms = content.permissions[s.phase] ?? { explore: false, travel: false, forge: false };
  const travel = resolveTravelQuote({ state: s, config: content.config, allowed: perms.travel });
  renderVitals(s, travel, voyage.getMaxEnergy(), nodeDeps);
  renderBrief(s, nodeDeps);
  renderActionButtons(
    s,
    {
      survey: resolveSurveyQuote({
        state: s,
        exploreCost: voyage.getExploreCost(),
        allowed: perms.explore,
      }),
      travel,
      // Same gate the old Desperate Measure used: travel-permitted phases only,
      // and never during the guided tutorial.
      burner: perms.travel && !s.tutorialInProgress ? voyage.getBurnerOffers() : [],
    },
    nodeDeps,
  );
  renderForge({
    engine: resolveForgeQuote({
      tierKey: "engineTier",
      state: s,
      config: content.config,
      allowed: perms.forge,
    }),
    weapon: resolveForgeQuote({
      tierKey: "weaponTier",
      state: s,
      config: content.config,
      allowed: perms.forge,
    }),
  });
  syncJournalButton();
};
const menu = createMenu({
  voyage,
  registry,
  getQuote: (actionId) => voyage.getQuote(actionId),
  content,
});
const { addMenuItem, clearMenu, syncActiveMenu } = menu;
const syncSensors = (): void => {
  const renderSeq = ++artRenderSeq;
  const artDisplay = el("art-display");
  const bridgeScene = el("bridge-scene");
  const snap = voyage.getSnapshot();
  const labelEl = el("art-label");
  if (labelEl && snap.isSurveyed) labelEl.textContent = snap.dimName;
  if (!artDisplay || !bridgeScene) return;
  if (bridgeScene.dataset.dimName !== snap.dimName) {
    bridgeScene.replaceChildren();
    bridgeScene.dataset.dimName = snap.dimName;
    if (artDisplay.dataset.dimName !== snap.dimName) {
      artDisplay.dataset.dimName = snap.dimName;
    }
  }
  const markup = art.render(
    snap.dimName,
    (asyncMarkup) => {
      const cur = voyage.getSnapshot();
      if (asyncMarkup && renderSeq === artRenderSeq && cur.dimName === snap.dimName) {
        bridgeScene.innerHTML = asyncMarkup;
      }
    },
    { width: window.innerWidth, height: window.innerHeight },
  );
  if (markup) bridgeScene.innerHTML = markup;
  const vectorMarkup = vectorArt.render(snap.dimName, (asyncMarkup) => {
    const cur = voyage.getSnapshot();
    if (
      asyncMarkup &&
      renderSeq === artRenderSeq &&
      cur.dimName === snap.dimName &&
      cur.isSurveyed
    ) {
      artDisplay.innerHTML = asyncMarkup;
    }
  });
  if (snap.isSurveyed) {
    if (vectorMarkup) artDisplay.innerHTML = vectorMarkup;
  } else {
    if (!document.getElementById("art-glyph") || !document.getElementById("art-label")) {
      artDisplay.innerHTML = '<div id="art-glyph"></div><span id="art-label">SIGNAL LOCKED</span>';
    } else {
      const lbl = document.getElementById("art-label");
      if (lbl) lbl.textContent = "SIGNAL LOCKED";
    }
    fx.bindArtGlyph(el("art-glyph"));
    fx.applyThemeStyles(snap.dimName.split(" ")[0] ?? "");
  }
};
let artResizeTimer: number | undefined;
/** Latest art render wins: an older async reply must not overwrite a newer size. */
let artRenderSeq = 0;
window.addEventListener("resize", () => {
  window.clearTimeout(artResizeTimer);
  artResizeTimer = window.setTimeout(syncSensors, ART_RESIZE_DEBOUNCE_MS);
});
const syncSettings = (): void => {
  const prefs = save.loadAudioPrefs();
  if (prefs) sound.applyPrefs(prefs);
  const sel = document.getElementById("select-ambient-mode") as HTMLSelectElement | null;
  if (sel && sel.options.length === 0) {
    const opts: [AmbientMode, string][] = [
      ["rails", "Ley-Rail Rhythm (Kinetic)"],
      ["telemetry", "Bridge Telemetry (Lo-Fi)"],
      ["rift-drift", "Rift Drift (Ambient)"],
      ["waypoint-pulse", "Waypoint Pulse (Rhythmic)"],
      ["event-horizon", "Event Horizon (Sparse)"],
      ["none", "Silence"],
    ];
    for (const [val, label] of opts) {
      const o = document.createElement("option");
      o.value = val;
      o.textContent = label;
      sel.appendChild(o);
    }
  }
  if (sel) sel.value = sound.ambientMode;
  const ambSlider = document.getElementById("slider-ambient-vol") as HTMLInputElement | null;
  if (ambSlider) ambSlider.value = String(sound.ambientSliderVal);
  const ambLbl = el("lbl-ambient-vol");
  if (ambLbl) ambLbl.textContent = `${Math.round(sound.ambientSliderVal)}%`;
  const sfxSlider = document.getElementById("slider-sfx-vol") as HTMLInputElement | null;
  if (sfxSlider) sfxSlider.value = String(sound.sfxSliderVal);
  const sfxLbl = el("lbl-sfx-vol");
  if (sfxLbl) sfxLbl.textContent = `${Math.round(sound.sfxSliderVal)}%`;
  const muteBtn = btn("btn-toggle-mute");
  if (muteBtn) {
    muteBtn.setAttribute("aria-checked", String(!sound.isMuted));
  }
  const recordLine = el("start-record");
  if (recordLine) {
    const record = readRecords(localStorage);
    recordLine.textContent = content.text.formatVoyageRecord(record.bestWaypoint, record.voyages);
  }
  const ignite = btn("btn-ignite");
  if (ignite) {
    const saved = save.loadOrDiscard();
    ignite.textContent = saved
      ? content.text.btnContinue(saved.jumpCount)
      : content.text.btnContinueEmpty;
    ignite.disabled = !saved;
    // No archive means no Continue: a dead primary CTA reads as a broken game.
    ignite.hidden = !saved;
    ignite.title = saved ? "" : "No voyage in the archive yet.";
  }
  const resetBtn = btn("btn-reset-save");
  const resetLabel = resetBtn?.querySelector<HTMLElement>(".archive-btn-label");
  if (resetLabel) resetLabel.textContent = content.text.btnNewGame;
  const lblForge = el("lbl-forge");
  if (lblForge) lblForge.textContent = content.text.lblForge;
  const navTitle = el("lbl-nav-title");
  if (navTitle) navTitle.textContent = content.text.lblNavTitle;
  const tabLabels: [string, string][] = [
    ["tab-settings", "Settings"],
    ["tab-sensors", "Sensors"],
    ["tab-bridge", "Bridge"],
    ["tab-forge", "Improve"],
    ["tab-manual", "Manual"],
  ];
  for (const [id, label] of tabLabels) {
    const t = btn(id);
    if (t && !t.textContent.trim()) t.textContent = label;
  }
  syncJournalButton();
};
const disableAllButtons = (): void => {
  document.querySelectorAll("button").forEach((b) => {
    // The wreck screen stays operable so the player can acknowledge the loss.
    if (!b.closest("#wreck-screen")) (b as HTMLButtonElement).disabled = true;
  });
};
let navReturnFocus: HTMLElement | null = null;
let pendingFocus: HTMLElement | null = null;
// The jump control is disabled during the jump, so restore only once IDLE is back.
const restorePendingFocus = (): void => {
  const target = pendingFocus;
  pendingFocus = null;
  if (chapterSummaryOpen) {
    btn("btn-new-voyage")?.focus();
    return;
  }
  if (!target) return;
  target.focus?.();
  if (document.activeElement !== target) el("location-name")?.focus();
};
const showNavScreen = (visible: boolean): void => {
  const s = el("nav-screen");
  if (!s) return;
  if (visible) {
    s.setAttribute("role", "dialog");
    s.setAttribute("aria-modal", "true");
    s.setAttribute("aria-label", "Navigation choices");
    s.style.display = "flex";
    if (!s.hasAttribute("tabindex")) s.setAttribute("tabindex", "-1");
    navReturnFocus = document.activeElement as HTMLElement | null;
    // Choices render after this call; focus the vector once it exists.
    requestAnimationFrame(() => {
      const node = s.querySelector<HTMLElement>(".compass-node");
      if (node) node.focus();
      else s.focus();
    });
  } else {
    s.style.display = "none";
    pendingFocus = navReturnFocus;
    navReturnFocus = null;
  }
};
// Keep Tab within the visible nav dialog; inert while the screen is hidden.
const trapNavTab = (event: KeyboardEvent): void => {
  if (event.key !== "Tab") return;
  const screen = el("nav-screen");
  if (!screen || getComputedStyle(screen).display === "none") return;
  const focusables = Array.from(
    screen.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
  );
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (!screen.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
};
const schedule = (fn: () => void, ms: number): void => {
  window.setTimeout(fn, ms);
};
// Difficulty chosen on the departure manifest; remembered so a reload keeps it.
// It only applies to a new voyage - a saved run carries its own difficulty.
const DIFFICULTY_STORAGE_KEY = "rift.difficulty";
const difficultyGrid = el("difficulty-grid");

const readStoredDifficulty = (): DifficultyId => {
  try {
    const stored = localStorage.getItem(DIFFICULTY_STORAGE_KEY);
    return isDifficultyId(stored) ? stored : DEFAULT_DIFFICULTY_ID;
  } catch {
    // Storage unavailable: fall back to Standard.
    return DEFAULT_DIFFICULTY_ID;
  }
};

const createDifficultyCard = (id: DifficultyId, preset: DifficultyPreset): HTMLLabelElement => {
  const label = difficulty.label(id);
  const card = document.createElement("label");
  card.className = "difficulty-card";
  card.dataset.preset = id;

  const head = document.createElement("span");
  head.className = "difficulty-card__head";
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "difficulty";
  radio.value = id;
  radio.className = "difficulty-card__radio";
  radio.setAttribute("aria-label", label);
  const name = document.createElement("span");
  name.className = "difficulty-card__name";
  name.textContent = label;
  const badge = document.createElement("span");
  badge.className = "difficulty-card__badge";
  badge.setAttribute("aria-hidden", "true");
  badge.textContent = "Selected";
  head.append(radio, name, badge);

  const describedBy: string[] = [];
  const identity = document.createElement("span");
  if (preset.identity) {
    identity.className = "difficulty-card__identity";
    identity.id = `difficulty-identity-${id}`;
    identity.textContent = preset.identity;
    describedBy.push(identity.id);
  }

  const mods = document.createElement("span");
  mods.className = "difficulty-card__mods";
  mods.id = `difficulty-mods-${id}`;
  const lines = describeDifficulty(preset, content.config, content.sectorPoolCounts);
  if (lines.length === 0) {
    const empty = document.createElement("span");
    empty.className = "difficulty-card__empty";
    empty.textContent = "No modifiers.";
    mods.append(empty);
  } else {
    for (const line of lines) {
      const row = document.createElement("span");
      row.className = "difficulty-card__row";
      const label = document.createElement("span");
      label.className = "difficulty-card__label";
      label.textContent = line.label;
      const leader = document.createElement("span");
      leader.className = "difficulty-card__leader";
      leader.setAttribute("aria-hidden", "true");
      const value = document.createElement("span");
      value.className = `difficulty-card__value difficulty-card__value--${line.tone}`;
      value.textContent = line.value;
      row.append(label, leader, value);
      mods.append(row);
    }
    // The visible rows are terse; give assistive tech the full comparison.
    const spoken = document.createElement("span");
    spoken.className = "visually-hidden";
    spoken.id = `${mods.id}-spoken`;
    spoken.textContent = lines.map((line) => line.aria).join(" ");
    mods.append(spoken);
    describedBy.push(spoken.id);
  }
  if (describedBy.length > 0) radio.setAttribute("aria-describedby", describedBy.join(" "));

  card.append(head, ...(preset.identity ? [identity] : []), mods);
  return card;
};

const syncDifficultySelection = (id: DifficultyId, persist = true): void => {
  for (const card of difficultyGrid?.querySelectorAll<HTMLLabelElement>(".difficulty-card") ?? []) {
    const selected = card.dataset.preset === id;
    card.dataset.selected = String(selected);
    const radio = card.querySelector<HTMLInputElement>('input[type="radio"]');
    if (radio) radio.checked = selected;
  }
  if (!persist) return;
  devLog.info("difficulty", `preset selected: ${id}`);
  try {
    localStorage.setItem(DIFFICULTY_STORAGE_KEY, id);
  } catch {
    // Remembering the choice is best-effort.
  }
};

if (difficultyGrid) {
  for (const id of difficulty.ids()) {
    const preset = difficulty.preset(id);
    if (preset) difficultyGrid.append(createDifficultyCard(id, preset));
  }
  syncDifficultySelection(readStoredDifficulty(), false);
  difficultyGrid.addEventListener("change", (event) => {
    const input = event.target;
    if (
      input instanceof HTMLInputElement &&
      input.type === "radio" &&
      isDifficultyId(input.value)
    ) {
      syncDifficultySelection(input.value);
    }
  });
}

const getDifficultyId = (): DifficultyId | undefined => {
  const checked = difficultyGrid?.querySelector<HTMLInputElement>(
    'input[name="difficulty"]:checked',
  );
  return checked && isDifficultyId(checked.value) && difficulty.has(checked.value)
    ? checked.value
    : undefined;
};

// The manifest pages between the difficulty board and the cargo bay on narrow
// screens. The switch is the accessible control; a horizontal swipe is an
// enhancement (CSS limits touch to vertical panning on the panes).
const departurePanes = el("departure-panes");
const departureSwitch = el("departure-switch");
const paneDifficulty = el("pane-difficulty");
const paneCargo = el("pane-cargo");
const paneDifficultyButton = btn("btn-pane-difficulty");
const paneCargoButton = btn("btn-pane-cargo");
// shortcut: paging uses the viewport while the manifest layout uses its
// container; in the ~32px band between them both panes stack instead of
// paging. Drive both from one measured width if that band ever matters.
const narrowDeparture = window.matchMedia("(max-width: 760px)");
let activeDeparturePane: "difficulty" | "cargo" = "difficulty";

const syncDeparturePanes = (): void => {
  const narrow = narrowDeparture.matches;
  if (departureSwitch) departureSwitch.hidden = !narrow;
  // Never hide the pane that holds focus; hand focus to its switch button.
  if (narrow && activeDeparturePane !== "cargo" && paneCargo?.contains(document.activeElement)) {
    paneCargoButton?.focus();
  }
  if (
    narrow &&
    activeDeparturePane !== "difficulty" &&
    paneDifficulty?.contains(document.activeElement)
  ) {
    paneDifficultyButton?.focus();
  }
  if (paneDifficulty) paneDifficulty.hidden = narrow && activeDeparturePane !== "difficulty";
  if (paneCargo) paneCargo.hidden = narrow && activeDeparturePane !== "cargo";
  paneDifficultyButton?.setAttribute("aria-pressed", String(activeDeparturePane === "difficulty"));
  paneCargoButton?.setAttribute("aria-pressed", String(activeDeparturePane === "cargo"));
};

const setDeparturePane = (pane: "difficulty" | "cargo"): void => {
  activeDeparturePane = pane;
  syncDeparturePanes();
};

paneDifficultyButton?.addEventListener("click", () => setDeparturePane("difficulty"));
paneCargoButton?.addEventListener("click", () => setDeparturePane("cargo"));
narrowDeparture.addEventListener?.("change", syncDeparturePanes);
syncDeparturePanes();

let departureSwipe: { x: number; y: number } | null = null;
departurePanes?.addEventListener("pointerdown", (event) => {
  if (!narrowDeparture.matches || !event.isPrimary) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  departureSwipe = { x: event.clientX, y: event.clientY };
});
// Listen on the window so a drag released outside the panes still ends cleanly.
window.addEventListener("pointerup", (event) => {
  if (!event.isPrimary) return;
  const start = departureSwipe;
  departureSwipe = null;
  if (!start || !narrowDeparture.matches) return;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  setDeparturePane(dx < 0 ? "cargo" : "difficulty");
});
window.addEventListener("pointercancel", (event) => {
  if (event.isPrimary) departureSwipe = null;
});

const deps: EngineDeps = {
  syncUI,
  addMenuItem,
  clearMenu,
  syncActiveMenu,
  syncSensors,
  syncSettings,
  disableAllButtons,
  showWreck: (message) => {
    // A terminal wreck always wins over an open or pending chapter summary:
    // drop the journal dialog state so Escape cannot hide the wreck or clear inert.
    chapterSummaryOpen = false;
    chapterReturnFocus = null;
    pendingChapterSummary = null;
    journalPages = [];
    journalIndex = 0;
    pendingStoryEvents.length = 0;
    const snap = voyage.getSnapshot();
    const stranded = voyage.getPhase() === content.phases.stranded;
    // New-best is decided against the stored best before this voyage folds in.
    const prevBest = readRecords(localStorage).bestWaypoint;
    const rec = recordVoyage(localStorage, snap.jumpCount);
    renderWreck(
      snap,
      stranded,
      message,
      {
        bestWaypoint: rec.bestWaypoint,
        voyages: rec.voyages,
        newBest: snap.jumpCount > prevBest,
      },
      difficulty,
    );
    const screen = el("wreck-screen");
    if (screen) screen.hidden = false;
    el("game-container")?.setAttribute("inert", "");
    btn("btn-new-voyage")?.focus();
  },
  setChoices,
  resetNav,
  appendLog: (msg, cls) => appendLog(msg, cls),
  logError: (msg) => devLog.error("engine", msg),
  confirmReset: () => window.confirm("Purge all voyage telemetry and restart from Waypoint 1?"),
  reload: () => {
    // The tutorial's unload guard must not block an app-initiated reload; the
    // archive is already cleared at this point, so a cancelled prompt would
    // strand the player on a wreck with nothing saved.
    mentor.disable();
    window.location.reload();
  },
  lockUI: () => el("right-panel")?.classList.add(content.dom.classes.lockedUI),
  showStarted: (started) => {
    const start = el("start-screen");
    if (start) start.style.display = started ? "none" : "";
    const game = el("game-container");
    if (game) game.style.display = started ? "flex" : "none";
  },
  scrollStarted: () => engine.scrollToPane(2),
  readPaletteVar: (type, variable) => {
    const classes: Record<string, string> = {
      damage: content.dom.classes.logDamage,
      lore: content.dom.classes.logLore,
      success: content.dom.classes.logSuccess,
      system: content.dom.classes.logSystem,
      event: content.dom.classes.logEvent,
      help: content.dom.classes.logHelp,
    };
    const probe = document.createElement("div");
    probe.className = `${content.dom.classes.logEntry} ${classes[type] ?? ""}`;
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).getPropertyValue(variable).trim();
    probe.remove();
    return value || null;
  },
  scrollEncounterChoices: () => {
    el("encounter-choices")?.scrollIntoView({
      behavior: reducedMotionQuery.matches ? "auto" : "smooth",
      block: "nearest",
    });
  },
  showNavScreen,
  schedule,
  onSyncTabs,
  onScrollToPane,
  afterUpdateUI: () => mentor.applyLocks(),
};

engine = new EngineService({
  registry,
  config: content.config,
  voyage,
  difficulty,
  deps,
  save,
  sound,
  fx,
  art,
  text: content.text,
  glossary: HUD_GLOSSARY,
  transitions: content.transitions,
  phases: content.phases,
  logClasses: {
    logSystem: content.dom.classes.logSystem,
    logEvent: content.dom.classes.logEvent,
    logDamage: content.dom.classes.logDamage,
    logHelp: content.dom.classes.logHelp,
    logLore: content.dom.classes.logLore,
  },
});

hostDeps.engine = {
  executeQuote: (quote) => engine.executeQuote(quote),
  exploreNode: () => engine.exploreNode(),
  desperateScavenge: () => engine.desperateScavenge(),
  notePluginMutation: () => engine.notePluginMutation(),
};
const phaseMachine = new PhaseMachine({
  transitionTo: (phase) => engine.transitionTo(phase),
  executeQuote: (quote) => {
    bus.emit("beforeAction", { actionId: quote.id });
    const result = engine.executeQuote(quote);
    bus.emit("afterAction", { actionId: quote.id, success: result.success });
  },
  log: (text, cls) => engine.log(text, cls ?? engine.logClass("logSystem")),
  updateUI: () => engine.updateUI(),
  lockdownGameOver: (msg) => engine.lockdownGameOver(msg),
  setChoices: deps.setChoices,
  resetNav: deps.resetNav,
  addMenuItem: deps.addMenuItem,
  clearMenu: deps.clearMenu,
  registry,
  voyage,
  text: content.text,
  phases: {
    idle: content.phases.idle,
    encounter: content.phases.encounter,
    yardRoot: content.phases.yard_root,
    yardCategory: content.phases.yard_category,
    missionBoard: content.phases.mission_board,
    navigating: content.phases.navigating,
    jumping: content.phases.jumping,
    dead: content.phases.dead,
    stranded: content.phases.stranded,
  },
  resources: {
    module: content.resources.module ?? "module",
    carriage: content.resources.carriage ?? "carriage",
  },
  classes: {
    btnBurner: content.dom.classes.btnBurner,
    btnTravel: content.dom.classes.btnTravel,
    btnAction: content.dom.classes.btnAction,
    logSuccess: content.dom.classes.logSuccess,
  },
  showNavScreen,
  onIdle: restorePendingFocus,
  fx,
  sound,
  missionFilter: (missionId, snap) => mentor.boardVisible(missionId, snap),
});
engine.attachHooks(phaseMachine.hooks);

{
  let lastPhase = voyage.getPhase();
  voyage.hooks.onTransition = (phase) => {
    if (lastPhase !== phase) {
      bus.emit("onExit", { phase: lastPhase });
      lastPhase = phase;
      bus.emit("onEnter", { phase });
      bus.emit(`onEnter:${phase}`, { phase });
      if (phase === content.phases.dead || phase === content.phases.stranded) {
        pendingChapterSummary = null;
        bus.emit("onDeath", { phase });
      }
    } else {
      bus.emit("onEnter", { phase });
      bus.emit(`onEnter:${phase}`, { phase });
    }
    if (phase === content.phases.idle && pendingChapterSummary) {
      openPendingChapterSummary();
    }
  };
  voyage.hooks.onSound = (kind) => {
    if (kind === "success") sound.playActionSuccess();
    else sound.playActionDamage();
  };
  voyage.hooks.onSave = () => {
    bus.emit("onSave", {});
    bus.emit("afterJump", { jumpCount: voyage.getSnapshot().jumpCount });
    // Persist committed voyage state now; the async pass adds plugin grants once idle.
    save.save();
    void save.saveAsync();
  };
  voyage.hooks.onYardPurchase = (itemKey) => {
    bus.emit("afterAction", { actionId: `yard:${itemKey}`, success: true });
  };
  voyage.hooks.onChapterClose = (summary, page) => openChapterSummary(summary, page);
}

fx.bindCanvas(document.getElementById("fx-canvas") as HTMLCanvasElement | null);
fx.bindArtGlyph(el("art-glyph"));
fx.bindChrome(el("game-container"), el("bridge-scene"));
export const app = {
  registry,
  conduit,
  voyage,
  engine,
  host,
  save,
  sound,
  art,
  fx,
  cutscene,
  motion,
};

function bind(): void {
  btn("btn-explore")?.addEventListener("click", () => {
    if (engine.exploreNode()) focusFirstEnabled(el("encounter-choices"));
  });
  // After a menu action the menu re-renders or closes: keep keyboard focus alive.
  el("encounter-choices")?.addEventListener("click", () => {
    queueMicrotask(() => {
      const survey = btn("btn-explore") as HTMLButtonElement | null;
      if (voyage.getPhase() === content.phases.idle && survey && !survey.disabled) {
        survey.focus();
        return;
      }
      focusFirstEnabled(el("encounter-choices"));
    });
  });
  btn("btn-travel")?.addEventListener("click", () => engine.initiateTravel());
  const focusAfterBurner = (): void => {
    const offers = el("burner-offers");
    if (offers && !offers.hidden) {
      const next = Array.from(offers.querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => !button.hidden && !button.disabled,
      );
      if (next) {
        next.focus();
        return;
      }
    }
    const travel = btn("btn-travel") as HTMLButtonElement | null;
    if (travel && !travel.disabled) {
      travel.focus();
      return;
    }
    const explore = btn("btn-explore") as HTMLButtonElement | null;
    if (explore && !explore.disabled) explore.focus();
  };
  el("burner-offers")?.addEventListener("click", (event) => {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>("button[data-burn-kind]")
        : null;
    if (!target) return;
    const kind = target.dataset.burnKind;
    if (kind !== "plating" && kind !== "module" && kind !== "carriage") return;
    const itemName = target.dataset.burnItem || null;
    void (async () => {
      let removeModules: string[] = [];
      for (;;) {
        const outcome = engine.feedBurner(kind, itemName, removeModules);
        if (outcome.status === "choose-module") {
          const pick = await chooseOutfitRemoval(
            document.getElementById("outfit-dialog") as HTMLDialogElement | null,
            {
              title: content.text.outfitOverflowModuleTitle(outcome.offer.itemName ?? ""),
              candidates: outcome.candidates,
              cancelLabel: content.text.outfitCancel,
            },
          );
          if (pick === null) return;
          removeModules = [...removeModules, pick];
          continue;
        }
        if (outcome.status === "ready") focusAfterBurner();
        return;
      }
    })();
  });
  btn("btn-forge-engine")?.addEventListener("click", () => engine.forgeUpgrade("engineTier"));
  btn("btn-forge-weapon")?.addEventListener("click", () => engine.forgeUpgrade("weaponTier"));
  btn("btn-reset-save")?.addEventListener("click", () => {
    engine.resetGame(true);
  });
  const importSaveInput = document.getElementById("input-import-save") as HTMLInputElement | null;
  const setArchiveStatus = (message: string): void => {
    const status = el("save-archive-status");
    if (status) status.textContent = message;
  };
  btn("btn-export-save")?.addEventListener("click", () => {
    save.save();
    const data = save.exportSave();
    if (!data) {
      setArchiveStatus("No archived voyage to export.");
      return;
    }
    const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `rift-rails-save-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    setArchiveStatus("Save exported.");
  });
  btn("btn-import-save")?.addEventListener("click", () => importSaveInput?.click());
  importSaveInput?.addEventListener("change", () => {
    const file = importSaveInput.files?.[0];
    if (!file) return;
    void file.text().then((raw) => {
      importSaveInput.value = "";
      if (!window.confirm("Replace the archived voyage with this save file?")) return;
      const result = save.importSave(raw);
      if (result === "ok") {
        deps.reload?.();
        return;
      }
      setArchiveStatus(
        result === "too-large"
          ? "Save file is too large."
          : result === "write-failed"
            ? "Save could not be stored."
            : "That file is not a valid Rift Rails save.",
      );
    });
  });
  /** Load the tutorial cargo and start its voyage; returns false if it stayed on the title. */
  const startTutorial = async (options: { confirmPurge: boolean }): Promise<boolean> => {
    let loaded = false;
    try {
      // Load before confirming: a failed load keeps the archived voyage.
      await loadTutorialPlugin();
      loaded = true;
      if (options.confirmPurge && save.hasSave() && !window.confirm(PURGE_CONFIRM_TEXT)) {
        await detachTutorialPlugin("tutorial-cancelled");
        return false;
      }
      if (save.hasSave()) save.clear();
      voyageActive = true;
      refreshPluginsPanel();
      // The tutorial teaches the tuned Standard economy, never the stored preset.
      engine.ignite(DEFAULT_DIFFICULTY_ID);
      // Persist the marker immediately: the first autosave is a mission accept
      // or jump, and a refresh before then still needs the resume guard.
      voyage.setTutorialInProgress(true);
      save.save();
      mentor.enable({ force: true });
      return true;
    } catch (err) {
      if (loaded) await detachTutorialPlugin("tutorial-failed");
      const error = el("start-error");
      if (error) error.textContent = err instanceof Error ? err.message : String(err);
      return false;
    }
  };

  type ResumeChoice = "normal" | "restart" | "cancel";
  const askUnfinishedTutorial = (): Promise<ResumeChoice> => {
    const dialog = document.getElementById("tutorial-resume-dialog") as HTMLDialogElement | null;
    // No native modal support: keep the archive unless the player explicitly continues.
    if (!dialog || typeof dialog.showModal !== "function") {
      return Promise.resolve(
        window.confirm(
          "This archive belongs to the unfinished tutorial voyage. Continue as a normal voyage? Cancel keeps the archive.",
        )
          ? "normal"
          : "cancel",
      );
    }
    dialog.returnValue = "";
    return new Promise((resolve) => {
      const onClose = (): void => {
        dialog.removeEventListener("close", onClose);
        const value = dialog.returnValue;
        dialog.returnValue = "";
        resolve(value === "normal" || value === "restart" ? value : "cancel");
      };
      dialog.addEventListener("close", onClose);
      dialog.showModal();
    });
  };

  btn("btn-new-game")?.addEventListener("click", () => showDeparture(true));
  btn("btn-tutorial")?.addEventListener("click", () => {
    sound.init();
    const tutorialBtn = btn("btn-tutorial");
    const tutorialLabel = tutorialBtn?.textContent ?? "Tutorial";
    if (tutorialBtn) {
      tutorialBtn.disabled = true;
      tutorialBtn.textContent = "Loading cargo...";
    }
    void (async () => {
      try {
        await startTutorial({ confirmPurge: true });
      } finally {
        if (tutorialBtn) {
          tutorialBtn.disabled = false;
          tutorialBtn.textContent = tutorialLabel;
        }
      }
    })();
  });
  btn("btn-back-to-title")?.addEventListener("click", () => showDeparture(false));
  btn("btn-depart")?.addEventListener("click", () => {
    sound.init();
    const depart = btn("btn-depart");
    const departLabel = depart?.textContent ?? "Depart";
    // Cargo finishes loading before the voyage starts; say so while it does.
    if (depart) {
      depart.disabled = true;
      depart.textContent = "Loading cargo...";
    }
    void (async () => {
      try {
        await bundledPluginsReady;
        if (save.hasSave() && !window.confirm(PURGE_CONFIRM_TEXT)) {
          return;
        }
        if (save.hasSave()) save.clear();
        voyageActive = true;
        refreshPluginsPanel();
        engine.ignite(getDifficultyId());
        // Hide only the manifest: showStarted() owns the title screen now.
        const departure = el("departure-screen");
        if (departure) departure.hidden = true;
        window.setTimeout(() => storylineService?.start(), 180);
      } catch (err) {
        const error = el("departure-error");
        if (error) error.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        if (depart) {
          depart.disabled = false;
          depart.textContent = departLabel;
        }
      }
    })();
  });
  btn("btn-new-voyage")?.addEventListener("click", () => {
    const screen = el("wreck-screen");
    // Chapter mode resumes play; only the terminal wreck path resets the run.
    if (screen?.dataset.mode === "chapter") {
      closeChapterSummary();
      return;
    }
    engine.resetGame(false);
  });
  btn("btn-open-journal")?.addEventListener("click", () => openJournalFromButton());
  btn("journal-prev")?.addEventListener("click", () => navigateJournal(-1));
  btn("journal-next")?.addEventListener("click", () => navigateJournal(1));
  btn("cutscene-btn-a")?.addEventListener("click", () => cutscene.advance(0));
  btn("cutscene-btn-b")?.addEventListener("click", () => cutscene.advance(1));
  document.addEventListener("keydown", (e) => cutscene.trapFocus(e));
  document.addEventListener("keydown", trapNavTab);
  document.addEventListener("keydown", (e) => {
    if (!chapterSummaryOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeChapterSummary();
      return;
    }
    if (!e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigateJournal(-1);
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        navigateJournal(1);
        return;
      }
    }
    if (e.key === "Tab") trapChapterTab(e);
  });
  document.addEventListener("focusin", (e) => {
    cutscene.trapFocus(e);
    if (!chapterSummaryOpen) return;
    const screen = el("wreck-screen");
    if (screen && e.target instanceof Node && !screen.contains(e.target)) {
      btn("btn-new-voyage")?.focus();
    }
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!chapterSummaryOpen) return;
      const screen = el("wreck-screen");
      if (screen && e.target instanceof Node && !screen.contains(e.target)) {
        e.preventDefault();
        btn("btn-new-voyage")?.focus();
      }
    },
    true,
  );

  const sel = document.getElementById("select-ambient-mode") as HTMLSelectElement | null;
  sel?.addEventListener("change", (e) => {
    const t = e.target as HTMLSelectElement;
    const mode = t.value as AmbientMode;
    sound.setAmbientMode(mode);
    engine.log(
      `[ACOUSTICS] Soundscape shifted to: ${t.options[t.selectedIndex]?.text ?? t.value}`,
      content.dom.classes.logSystem,
    );
  });
  const ambSlider = document.getElementById("slider-ambient-vol") as HTMLInputElement | null;
  ambSlider?.addEventListener("input", (e) => {
    const val = parseInt((e.target as HTMLInputElement).value, 10);
    const lbl = el("lbl-ambient-vol");
    if (lbl) lbl.textContent = `${val}%`;
    sound.setAmbientVolume(val);
  });
  const sfxSlider = document.getElementById("slider-sfx-vol") as HTMLInputElement | null;
  sfxSlider?.addEventListener("input", (e) => {
    const val = parseInt((e.target as HTMLInputElement).value, 10);
    const lbl = el("lbl-sfx-vol");
    if (lbl) lbl.textContent = `${val}%`;
    sound.setSfxVolume(val);
  });
  const muteBtn = btn("btn-toggle-mute");
  muteBtn?.addEventListener("click", () => {
    const isMuted = sound.toggleMute();
    muteBtn.setAttribute("aria-checked", String(!isMuted));
  });

  btn("btn-ignite")?.addEventListener("click", () => {
    if (!save.hasSave()) return;
    // SoundFXService.init(): void - boots Sonic Pi, then syncs prefs into the runtime.
    sound.init();
    const ignite = btn("btn-ignite");
    const igniteLabel = ignite?.textContent ?? "";
    if (ignite) {
      ignite.disabled = true;
      ignite.textContent = "Loading cargo...";
    }
    void (async () => {
      try {
        await bundledPluginsReady;
        // A resumed voyage carries its own plugin cargo; restore its storage
        // before any plugin mounts, then reconcile the enabled set to the save.
        const saved = save.load();
        // The marker is read before ignite(): loadState nulls tutorial-owned routes.
        let abandonedTutorialEscort: string | null = null;
        if (saved?.tutorialInProgress) {
          const choice = await askUnfinishedTutorial();
          if (choice === "cancel") {
            // The button was disabled while the modal held focus; re-enable it
            // before restoring focus, or the browser drops focus to the body.
            if (ignite) {
              ignite.disabled = false;
              ignite.textContent = igniteLabel;
            }
            ignite?.focus();
            return;
          }
          if (choice === "restart") {
            // The dialog is explicit consent; no second purge confirmation.
            await startTutorial({ confirmPurge: false });
            return;
          }
          if (saved.mission && isOwnedBy(saved.mission.id, TUTORIAL_PLUGIN_ID)) {
            abandonedTutorialEscort = saved.mission.label;
          }
        }
        if (saved) {
          // Resume owns the order: stop every worker, restore host storage,
          // then reconcile to the saved cargo. It resolves after the
          // membership write, so ignite() starts with final plugin state.
          await session.resume(saved);
        }
        voyageActive = true;
        refreshPluginsPanel();
        engine.ignite(undefined, saved);
        if (saved?.tutorialInProgress) {
          voyage.setTutorialInProgress(false);
          save.save();
          if (abandonedTutorialEscort) {
            engine.log(
              `[ESCORT] ${abandonedTutorialEscort} abandoned: tutorial voyages do not resume.`,
              content.dom.classes.logSystem,
            );
          }
        }
        window.setTimeout(() => storylineService?.start(), 180);
      } catch (err) {
        const error = el("start-error");
        if (error) error.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        if (ignite) {
          ignite.disabled = false;
          ignite.textContent = igniteLabel;
        }
      }
    })();
  });

  document.querySelectorAll<HTMLElement>("[data-inspect]").forEach((cell) => {
    cell.addEventListener("click", () => engine.inspect(cell.dataset.inspect ?? ""));
  });

  tabIds.forEach((id, idx) => {
    el(id)?.addEventListener("click", () => engine.scrollToPane(idx));
  });
  el("snap-slider")?.addEventListener("scroll", () => engine.syncTabsWithScroll(), {
    passive: true,
  });

  const dial = el("nav-vector");
  if (dial) nav.bindDial(dial);
}

bind();
{
  const overlay = el("cutscene-overlay") as (HTMLElement & { hidden: boolean }) | null;
  if (overlay) overlay.hidden = true;
  const tabs = getTabs();
  tabs.forEach((t, i) => {
    const active = i === 2;
    t.classList.toggle("active", active);
    if (active) t.setAttribute("aria-current", "true");
    else t.removeAttribute("aria-current");
  });
}
const registryUrl: string = import.meta.env.VITE_PLUGIN_REGISTRY || "./plugins/registry.json";
const logHook = {
  onLog: (m: string) => appendLog(m, content.dom.classes.logSystem),
};
const emptyRegistry = { version: 1 as const, plugins: [] };
refreshPluginsPanel = mountPluginsPanel(session, pluginHooks, emptyRegistry).refresh;
// Registry load runs in the background, but nothing mounts after the voyage
// starts: departing waits for this chain instead of racing it with a timeout.
bundledPluginsReady = loadPluginRegistry(registryUrl)
  .catch((err: unknown) => {
    logHook.onLog(
      `plugin registry unavailable: ${err instanceof Error ? err.message : String(err)}`,
    );
    return emptyRegistry;
  })
  .then(async (registry) => {
    pluginRegistryRef = registry;
    const panel = mountPluginsPanel(session, pluginHooks, registry);
    refreshPluginsPanel = panel.refresh;
    const crates = mountPluginCrates(session, pluginHooks, registry);
    const loaded = registry.plugins.length ? await session.boot(registry) : [];
    // Defaults finish loading after the bay was drawn: repaint both views.
    panel.refresh();
    crates.refresh();
    return loaded;
  });
engine.init();
(globalThis as unknown as { Engine: EngineService }).Engine = engine;
if (typeof location !== "undefined" && new URLSearchParams(location.search).has("debug")) {
  (globalThis as unknown as { __rift?: unknown }).__rift = app;
}
