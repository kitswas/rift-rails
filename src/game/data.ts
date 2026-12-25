import { hitChance } from "./odds";
import { BASE_CARRIAGE } from "./outfitting";
import type {
  ActionId,
  DeepReadonly,
  DifficultyId,
  DifficultyPreset,
  GameAction,
  GameConfig,
  GameData,
  GamePhaseNames,
  TextStrings,
  YardItem,
  YardKey,
} from "./types";

/** Recursively freezes plain objects and arrays; functions are left untouched. */
function deepFreeze<T>(value: DeepReadonly<T>): DeepReadonly<T> {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * Builds a complete game data graph. Overrides are merged into the config and
 * difficulty presets before any closure is created, so every action and text
 * function reads the values of the build it belongs to. The result is deep-frozen.
 */
export function buildGameData(overrides?: {
  config?: Partial<GameConfig>;
  difficulties?: Partial<Record<DifficultyId, Partial<DifficultyPreset>>>;
}): DeepReadonly<GameData> {
  const config: GameConfig = {
    MAX_HULL: 20,
    START_FUEL: 10,
    START_ENERGY: 2,
    MAX_TIER: 3,
    DEATH_HULL_THRESHOLD: 0,
    CRITICAL_HULL_THRESHOLD: 6,

    TRAVEL_BASE_FUEL_COST: 3,
    TRAVEL_TIER_MULT: 2,
    FORGE_BASE_FLUX_COST: 15,
    BURNER_PLATING_HULL_COST: 2,
    BURNER_PLATING_FUEL: 4,
    BURNER_PART_FUEL_DIVISOR: 3,

    EXO_DMG_MULT: 0.7,
    GREENHOUSE_FUEL_YIELD: 2,

    HUNT_SOLITARY_ENERGY: 1,
    HUNT_SOLITARY_WIN_RATE: 0.6,
    HUNT_SOLITARY_MAX_CHANCE: 1,
    HUNT_SOLITARY_FLUX: 3,
    HUNT_SOLITARY_FUEL: 4,
    HUNT_SOLITARY_HULL_DMG: 4,

    HUNT_PACK_ENERGY: 2,
    HUNT_PACK_WIN_RATE: 0.5,
    HUNT_PACK_MAX_CHANCE: 0.85,
    HUNT_PACK_FLUX: 18,

    HUNT_DEEP_ENERGY: 2,
    HUNT_DEEP_WIN_RATE: 0.3,
    HUNT_DEEP_MAX_CHANCE: 0.75,
    HUNT_DEEP_FLUX: 18,
    HUNT_DEEP_FUEL: 5,
    HUNT_DEEP_HULL_DMG: 8,
    HUNT_DEEP_WPN_REQ: 2,

    RES_SIPHON_ENERGY: 1,
    RES_SIPHON_FUEL: 5,
    RES_HARVEST_ENERGY: 1,
    RES_HARVEST_FLUX: 6,
    RES_DRILL_ENERGY: 2,
    RES_DRILL_HULL_DMG: 3,
    RES_DRILL_FLUX: 15,

    MAZE_BLAST_ENERGY: 1,
    MAZE_BLAST_BASE_DMG: 3,
    MAZE_BLAST_TIER_REDUC: 1,
    MAZE_BLAST_FLUX: 8,
    MAZE_MAP_ENERGY: 1,
    MAZE_MAP_FUEL_YIELD: 6,
    MAZE_MAP_FLUX_YIELD: 10,

    HUB_REST_FLUX_COST: 4,
    HUB_REST_HULL_YIELD: 6,

    HUB_FUEL_BASE_COST: 4,
    HUB_FUEL_TIER_COST: 2,
    HUB_FUEL_JUMPS_RESTORED: 2,

    WAYPOINT_HUB_INTERVAL: 10,

    JUMP_CHARGE_MS: 900,
    JUMP_TOTAL_MS: 1250,
    FX_STAR_COUNT: 220,
    FX_VIBRATE_PATTERN: [35, 45, 100],
    ...overrides?.config,
  };

  const dom: GameData["dom"] = {
    classes: {
      logEntry: "log-entry",
      logSystem: "log-system",
      logHelp: "log-help",
      logEvent: "log-event",
      logSuccess: "log-success",
      logDamage: "log-damage",
      logLore: "log-lore",
      lockedUI: "locked-ui",
      btnEnergy: "btn-energy",
      btnSuccess: "btn-success",
      btnAction: "btn-action",
      btnTravel: "btn-travel",
      btnBurner: "btn-burner",
      btnNewGame: "btn-new-game",
      screenShake: "screen-shake",
      chromaticFlash: "chromatic-flash",
      fxActive: "active",
      tutorialHighlight: "tutorial-highlight",
      contextualCue: "contextual-cue",
    },
    ids: {
      startScreen: "start-screen",
      wreckScreen: "wreck-screen",
      wreckPanel: "wreck-panel",
      wreckTitle: "wreck-title",
      wreckCause: "wreck-cause",
      journalDialog: "journal-dialog",
      journalPanel: "journal-panel",
      journalKicker: "journal-kicker",
      journalTitle: "journal-title",
      journalCause: "journal-cause",
      journalContinue: "journal-continue",
      wreckWaypoint: "wreck-waypoint",
      wreckBuild: "wreck-build",
      // Wreck ledger ids (realm/difficulty, split resources, record rows, stamp).
      wreckRealm: "wreck-realm",
      wreckDifficulty: "wreck-difficulty",
      wreckHull: "wreck-hull",
      wreckFuel: "wreck-fuel",
      wreckFlux: "wreck-flux",
      wreckRep: "wreck-rep",
      wreckBest: "wreck-best",
      wreckBestRow: "wreck-best-row",
      wreckVoyages: "wreck-voyages",
      wreckStamp: "wreck-stamp",
      btnNewVoyage: "btn-new-voyage",
      wreckKicker: "wreck-kicker",
      wreckLedger: "wreck-ledger",
      chapterLedger: "chapter-ledger",
      chapterClose: "chapter-close",
      journalDecor: "journal-decor",
      journalChapter: "journal-chapter",
      journalNav: "journal-nav",
      journalPrev: "journal-prev",
      journalNext: "journal-next",
      journalPage: "journal-page",
      btnOpenJournal: "btn-open-journal",
      briefSlot: "brief-slot",
      navScreen: "nav-screen",
      navChoices: "nav-choices",
      lblNavTitle: "lbl-nav-title",
      gameContainer: "game-container",
      bridgeScene: "bridge-scene",
      storyLog: "story-log",
      cutsceneOverlay: "cutscene-overlay",
      cutsceneChain: "cutscene-chain",
      cutsceneProgress: "cutscene-progress",
      cutsceneBody: "cutscene-body",
      cutsceneSpeaker: "cutscene-speaker",
      cutscenePortrait: "cutscene-portrait",
      cutsceneChoices: "cutscene-choices",
      cutsceneBtnA: "cutscene-btn-a",
      cutsceneBtnB: "cutscene-btn-b",
      cutsceneSkip: "cutscene-skip",
      locationName: "location-name",
      locationType: "location-type",
      encounterChoices: "encounter-choices",
      statHull: "stat-hull",
      statFuel: "stat-fuel",
      statEnergy: "stat-energy",
      statFlux: "stat-flux",
      statRep: "stat-rep",
      statSector: "stat-sector",
      eqEngine: "equip-engine",
      eqWeapon: "equip-weapon",
      eqModule: "equip-module",
      eqCarriage: "equip-carriage",
      btnExplore: "btn-explore",
      btnTravel: "btn-travel",
      burnerOffers: "burner-offers",
      burnerTitle: "burner-title",
      btnBurnPlating: "btn-burn-plating",
      btnIgnite: "btn-ignite",
      btnResetSave: "btn-reset-save",
      btnForgeEng: "btn-forge-engine",
      btnForgeWpn: "btn-forge-weapon",
      lblForge: "lbl-forge",
      rightPanel: "right-panel",
      snapSlider: "snap-slider",
      paneSettings: "pane-settings",
      paneSensors: "pane-sensors",
      paneBridge: "pane-bridge",
      paneForge: "pane-forge",
      paneManual: "pane-manual",
      tabSettings: "tab-settings",
      tabSensors: "tab-sensors",
      tabBridge: "tab-bridge",
      tabForge: "tab-forge",
      tabManual: "tab-manual",
      dimTypeCodex: "dim-type-codex",
      artDisplay: "art-display",
      artLabel: "art-label",
      artGlyph: "art-glyph",
      fxCanvas: "fx-canvas",
      selectAmbientMode: "select-ambient-mode",
      sliderAmbientVol: "slider-ambient-vol",
      sliderSfxVol: "slider-sfx-vol",
      lblAmbientVol: "lbl-ambient-vol",
      lblSfxVol: "lbl-sfx-vol",
      btnToggleMute: "btn-toggle-mute",
    },
  };

  const phases: GamePhaseNames = {
    start: "START",
    idle: "IDLE",
    dialogue: "DIALOGUE",
    encounter: "ENCOUNTER",
    navigating: "NAVIGATING",
    jumping: "JUMPING",
    dead: "DEAD",
    stranded: "STRANDED",
    yard_root: "YARD_ROOT",
    yard_category: "YARD_CATEGORY",
    mission_board: "MISSION_BOARD",
  };

  const yard: Record<YardKey, YardItem> = {
    conductor: BASE_CARRIAGE,
    astro: {
      name: "Astrolabe",
      type: "module",
      cost: 10,
      desc: "Lets you choose your path when the rails split during a Rift Jump.",
    },
    exo: {
      name: "Exoplating",
      type: "module",
      cost: 24,
      desc: "All Hull damage is reduced by 30%.",
    },
    map: {
      name: "Dimensional Map",
      type: "module",
      cost: 30,
      desc: "Lets you salvage ruins without taking damage.",
    },
    green: {
      name: "Greenhouse",
      type: "carriage",
      cost: 36,
      desc: "Makes Fuel after every Rift Jump.",
      moduleSlots: 1,
    },
    cargo: {
      name: "Cargo Carrier",
      type: "carriage",
      cost: 32,
      desc: "Three module mounts; no special systems.",
      moduleSlots: 3,
    },
    passenger: {
      name: "Passenger Carriage",
      type: "carriage",
      cost: 24,
      desc: "Two module mounts; no special systems.",
      moduleSlots: 2,
    },
  };

  const text: TextStrings = {
    initLog: "The Crucible Engine hums to life. The rails stretch into infinity.",
    lblForge: "Train Improvements",
    lblNavTitle: "Choose your path",
    btnIgnite: "Begin Voyage",
    btnContinue: (jump) => `Continue Voyage (Waypoint ${jump})`,
    btnContinueEmpty: "Continue Voyage",
    btnNewGame: "New Game",
    formatVoyageRecord: (best, voyages) =>
      best > 0
        ? `Best voyage: Waypoint ${best} · ${voyages} ${voyages === 1 ? "voyage" : "voyages"}`
        : "No completed voyages yet",
    noneState: "None",
    formatTier: (val) => `Tier ${val}`,
    formatPct: (val) => `${val}%`,
    formatStatPair: (val, max) => `${val} / ${max}`,
    formatDimName: (name) => `Realm: The ${name}`,
    formatDimType: (type) => `Type: ${type}`,
    formatSectorWaypoint: (jump) => `Waypoint ${jump}`,
    exploreName: (isHub) => (isHub ? "Look around" : "Survey Realm"),
    btnExploreClosed: (cost) => `${text.exploreName(false)} (-${cost} EN)`,
    btnExploreHub: (cost) => `${text.exploreName(true)} (-${cost} EN)`,
    formatCutsceneProgress: (beat, total) => `Beat ${beat} of ${total}`,
    formatChainLine: (actor, verb, target, outcome) => `${actor} ${verb} ${target}: ${outcome}`,
    btnJump: (cost) => `Rift Jump (-${cost} Fuel)`,
    burnerTitle: "Out of fuel? Worry not: chop up your train and feed it to the Burner.",
    btnBurnPlating: (costPct, fuel) => `Scrap Hull Plating (-${costPct}% Hull, +${fuel} Fuel)`,
    btnBurnModule: (itemName, fuel) => `Burn Module: ${itemName} (+${fuel} Fuel)`,
    btnBurnCarriage: (itemName, fuel) => `Burn Carriage: ${itemName} (+${fuel} Fuel)`,
    forgeEngineName: "Improve Crucible Engine",
    forgeWeaponName: "Improve Weapon Tier",
    forgeEngineDesc: (jumpCost) => `More Energy per Realm. Every jump costs ${jumpCost} more Fuel.`,
    forgeLowFuel: (nextJumpCost) => `Low Fuel: the next jump costs ${nextJumpCost}.`,
    forgeWeaponDesc: "Better odds in every fight.",
    forgeMaxed: "At the apex.",

    btnYardModules: "Browse Modules",
    btnYardCarriages: "Browse Carriages",
    btnYardLeave: "Leave the depot",
    btnYardBack: "Back to Categories",
    btnMissionLeave: "Leave the board",
    missionItemLabel: (label, desc, flux, rep) =>
      `${label} - +${flux} Flux, +${rep} Rep\n(${desc})`,
    missionLockedNote: (label, repReq) => `${label} requires Reputation ${repReq}.`,
    logMissionStart: (label) => `Mission accepted: ${label}.`,
    yardItemLabelMenu: (name, desc, cost) => `${name} - ${cost} Flux\n(${desc})`,
    yardReplaceWarning: (currentEq) => `[WARNING: Replaces ${currentEq}]`,
    yardOwned: `[ALREADY INSTALLED]`,
    logYardPurchase: (name) => `Installed: ${name}.`,

    logLocEnter: (name, label, jump) =>
      `Rift Jump #${jump} complete. Arrived at The ${name}: ${label}`,
    logEncounterTitle: (label, desc) => `<b>${label}:</b> ${desc}`,
    logGreenhouse: (yieldAmount) => `Greenhouse made +${yieldAmount} Fuel.`,
    logYardRemoved: (name) => `Removed: ${name}.`,
    outfitReplaceCarriageTitle: (itemName) => `Install ${itemName}: choose a carriage to remove`,
    outfitOverflowModuleTitle: (itemName) =>
      `Module capacity exceeded: choose a module to remove (${itemName})`,
    outfitCancel: "Cancel",
    formatModuleCapacity: (modules, capacity) =>
      `${modules.length ? modules.join(", ") : "None"} (${modules.length}/${capacity})`,
    formatCarriageCapacity: (carriages, capacity) =>
      `${carriages.length ? carriages.join(", ") : "None"} (${carriages.length}/${capacity})`,
    logMissionComplete: (label, flux, rep) =>
      `Mission complete: ${label}. +${flux} Flux, +${rep} Rep.`,
    logMissionAbandoned: (label) => `Route abandoned at the hub: ${label}. No pay.`,
    logMissionStep: (label, done, total) => `Route ${label}: ${done} of ${total} stops walked.`,
    logBurnPlating: (fuel) => `BURNER: Scrapped Hull plating for ${fuel} Fuel.`,
    logBurnPart: (itemName, fuel) => `BURNER: Fed ${itemName} to the Burner for ${fuel} Fuel.`,
    logDead: "TRAIN WRECKED. The voyage ends here.",
    logStranded: "STRANDED. No Fuel, Hull, or Energy.",
    formatActionBtn: (label, costStrs, prodStrs, reqStrs = [], noteStrs = []) => {
      const costs = costStrs.length ? `-${costStrs.join(", -")}` : "";
      const prods = prodStrs.length ? `+${prodStrs.join(", +")}` : "";
      const reqs = reqStrs.length ? ` [${reqStrs.join(", ")}]` : "";
      const notes = noteStrs.length ? ` · ${noteStrs.join(" · ")}` : "";
      const contents = [costs, prods].filter(Boolean).join(", ");
      const mainText = contents ? `${label} (${contents})` : label;
      return `${mainText}${notes}${reqs}`;
    },
    formatResVal: (val, resName) => `${val} ${resName}`,
    formatChance: (pct) => `${pct}% WIN`,
    formatFail: (strs) => `FAIL: -${strs.join(", -")}`,
    wreckTitleDead: "TRAIN WRECKED",
    wreckTitleStranded: "STRANDED",
    btnNewVoyage: "NEW VOYAGE",
    formatWreckBuild: (engineTier, weaponTier, gear) =>
      `Engine Tier ${engineTier} · Weapon Tier ${weaponTier}${gear.length ? ` · ${gear.join(" · ")}` : ""}`,
    wreckKicker: "AETHELGARD TRANSIT AUTHORITY // VOYAGE CLOSED",
    briefTitle: "Realm Request",
    briefClueLabel: "Clue",
    traitMarkLabel: "Trait",
    formatBriefProblem: (problem) => {
      switch (problem) {
        case "supply":
          return "The works here want a steady hand.";
        case "beasts":
          return "Something wild wants dealing with.";
        case "ruins":
          return "Old salvage wants pulling clear.";
        default:
          return "A local request waits for an answer.";
      }
    },
    briefStepLabel: "Step",
    briefResolvedLabel: "Resolved",
    journalTitle: "Voyage Journal",
    journalKicker: "AETHELGARD TRANSIT AUTHORITY // VOYAGE JOURNAL",
    formatJournalChapter: (n) => `Chapter ${n}`,
    formatJournalPage: (n, total) => `Page ${n} of ${total}`,
    journalPrev: "Previous page",
    journalNext: "Next page",
    journalOpen: "Open Journal",
    journalNavLabel: "Journal pages",
    journalEmpty: "No chapters recorded yet.",
    journalEmptyHint: "Close a Hub-to-Hub leg to press the first page.",
    formatProblemTag: (tag) => {
      switch (tag) {
        case "supply":
          return "Supply";
        case "beasts":
          return "Beasts";
        case "ruins":
          return "Ruins";
        default:
          return "Request";
      }
    },
    btnChapterContinue: "Continue Voyage",
    formatChapterPremise: (realm, waypoint) => `The leg closes at ${realm} on ${waypoint}.`,
    chapterCloseResolved: "Every Realm Request in this chapter was resolved.",
    chapterCloseUnresolved: "This chapter closes with unresolved Realm Requests.",
    journalRowWaypoint: "Waypoint",
    journalRowProblem: "Problem",
    journalRowSteps: "Steps resolved",
    journalRowRealm: "Realm",
    journalRowDifficulty: "Difficulty",
    formatJournalSteps: (resolved, total) => `${resolved} of ${total}`,
  };

  const difficulties: Record<DifficultyId, DifficultyPreset> = {
    // Standard carries one calibration override: the post-Burner hunt delta.
    normal: {
      id: "normal",
      label: "Standard",
      identity: "Baseline Roguelike Balance",
      huntWinRateDelta: 0.21,
      ...overrides?.difficulties?.normal,
    },
    easy: {
      id: "easy",
      label: "Casual",
      identity: "Scenic storyline",
      startFuel: 13,
      huntWinRateDelta: 0.19,
      hubCostDelta: -1,
      burnerHullCostDelta: 1,
      sectorPoolCounts: { res: 4, hunt: 3, maze: 2 },
      ...overrides?.difficulties?.easy,
    },
    hard: {
      id: "hard",
      label: "Survival",
      identity: "High-Pressure",
      startFuel: 5,
      huntWinRateDelta: -0.25,
      hullDamageDelta: 2,
      hubCostDelta: 4,
      ...overrides?.difficulties?.hard,
    },
  };

  const actions: Record<ActionId, GameAction> = {
    hub_yard: {
      label: "Visit the depot",
      uiClass: dom.classes.btnEnergy,
      isMenu: true,
      menuTarget: phases.yard_root,
      requires: {},
      consumes: [],
      produces: [],
    },
    hub_mission: {
      label: "Visit the mission board",
      uiClass: dom.classes.btnEnergy,
      isMenu: true,
      menuTarget: phases.mission_board,
      requires: {},
      consumes: [],
      produces: [],
    },
    res_siphon: {
      label: "Siphon Vapors",
      uiClass: dom.classes.btnEnergy,
      requires: {},
      consumes: [{ res: "energy", amount: (_s, c) => c.RES_SIPHON_ENERGY }],
      produces: [{ res: "fuel", amount: (_s, c) => c.RES_SIPHON_FUEL }],
      logSuccess: "Siphoned vapors into Fuel.",
    },
    res_harvest: {
      label: "Safe Harvest",
      uiClass: dom.classes.btnEnergy,
      requires: {},
      consumes: [{ res: "energy", amount: (_s, c) => c.RES_HARVEST_ENERGY }],
      produces: [{ res: "flux", amount: (_s, c) => c.RES_HARVEST_FLUX }],
      logSuccess: "Collected Flux from the local rock.",
    },
    res_drill: {
      label: "Deep Drill",
      uiClass: dom.classes.btnEnergy,
      requires: {},
      consumes: [
        { res: "energy", amount: (_s, c) => c.RES_DRILL_ENERGY },
        {
          res: "hull",
          amount: (_s, c, d) => Math.max(1, c.RES_DRILL_HULL_DMG + d.hullDamageDelta),
        },
      ],
      produces: [{ res: "flux", amount: (_s, c) => c.RES_DRILL_FLUX }],
      logSuccess: "Drilling cracked the Hull, but found Flux.",
    },
    maze_blast: {
      label: "Forced Passage",
      uiClass: dom.classes.btnEnergy,
      requires: {},
      consumes: [
        { res: "energy", amount: (_s, c) => c.MAZE_BLAST_ENERGY },
        {
          res: "hull",
          amount: (s, c, d) =>
            Math.max(
              0,
              c.MAZE_BLAST_BASE_DMG - s.engineTier * c.MAZE_BLAST_TIER_REDUC + d.hullDamageDelta,
            ),
        },
      ],
      produces: [{ res: "flux", amount: (_s, c) => c.MAZE_BLAST_FLUX }],
      logSuccess: "Blasted through the wreckage and took some Hull damage.",
    },
    maze_map_fuel: {
      label: "Extract Core [Map]",
      uiClass: dom.classes.btnSuccess,
      requires: { modules: yard.map!.name },
      consumes: [{ res: "energy", amount: (_s, c) => c.MAZE_MAP_ENERGY }],
      produces: [{ res: "fuel", amount: (_s, c) => c.MAZE_MAP_FUEL_YIELD }],
      logSuccess: "Dimensional Map found a safe way to a Power Core.",
    },
    maze_map_flux: {
      label: "Extract Artifact [Map]",
      uiClass: dom.classes.btnSuccess,
      requires: { modules: yard.map!.name },
      consumes: [{ res: "energy", amount: (_s, c) => c.MAZE_MAP_ENERGY }],
      produces: [{ res: "flux", amount: (_s, c) => c.MAZE_MAP_FLUX_YIELD }],
      logSuccess: "Dimensional Map found a safe path to an Eldritch Artifact.",
    },
    hunt_solitary: {
      label: "Engage Solitary Beast",
      uiClass: dom.classes.btnEnergy,
      requires: {},
      probability: (s, c, d) =>
        hitChance(
          c.HUNT_SOLITARY_WIN_RATE,
          c.HUNT_SOLITARY_MAX_CHANCE,
          s.weaponTier,
          d.huntWinRateDelta,
          c.MAX_TIER,
        ),
      consumes: [{ res: "energy", amount: (_s, c) => c.HUNT_SOLITARY_ENERGY }],
      produces: [
        { res: "flux", amount: (_s, c) => c.HUNT_SOLITARY_FLUX },
        { res: "fuel", amount: (_s, c) => c.HUNT_SOLITARY_FUEL },
      ],
      failConsumes: [
        {
          res: "hull",
          amount: (_s, c, d) => Math.max(1, c.HUNT_SOLITARY_HULL_DMG + d.hullDamageDelta),
        },
      ],
      logSuccess: "The beast fell. Its crystal gave Fuel and Flux.",
      logFail: "The beast got through and damaged the Hull.",
    },
    hunt_pack: {
      label: "Ambush Wild Pack",
      uiClass: dom.classes.btnEnergy,
      requires: {},
      probability: (s, c, d) =>
        hitChance(
          c.HUNT_PACK_WIN_RATE,
          c.HUNT_PACK_MAX_CHANCE,
          s.weaponTier,
          d.huntWinRateDelta,
          c.MAX_TIER,
        ),
      consumes: [{ res: "energy", amount: (_s, c) => c.HUNT_PACK_ENERGY }],
      produces: [{ res: "flux", amount: (_s, c) => c.HUNT_PACK_FLUX }],
      logSuccess: "Scattered the pack and collected Flux from their hides.",
      logFail: "The pack overwhelmed you, but the doors held. No Hull damage.",
    },
    hunt_deep: {
      label: "Big Beast Raid",
      uiClass: dom.classes.btnEnergy,
      requires: { weaponTier: config.HUNT_DEEP_WPN_REQ },
      probability: (s, c, d) =>
        hitChance(
          c.HUNT_DEEP_WIN_RATE,
          c.HUNT_DEEP_MAX_CHANCE,
          s.weaponTier,
          d.huntWinRateDelta,
          c.MAX_TIER,
        ),
      consumes: [{ res: "energy", amount: (_s, c) => c.HUNT_DEEP_ENERGY }],
      produces: [
        { res: "flux", amount: (_s, c) => c.HUNT_DEEP_FLUX },
        { res: "fuel", amount: (_s, c) => c.HUNT_DEEP_FUEL },
      ],
      failConsumes: [
        {
          res: "hull",
          amount: (_s, c, d) => Math.max(1, c.HUNT_DEEP_HULL_DMG + d.hullDamageDelta),
        },
      ],
      logSuccess: "The big beast fell. Collected lots of Flux and Fuel.",
      logFail: "The big beast crushed the outer Hull.",
    },
    hub_rest: {
      label: "Dockyard Repairs",
      requires: {},
      consumes: [
        {
          res: "flux",
          amount: (_s, c, d) => Math.max(1, c.HUB_REST_FLUX_COST + d.hubCostDelta),
        },
      ],
      produces: [{ res: "hull", amount: (_s, c) => c.HUB_REST_HULL_YIELD }],
      logSuccess: "The Mission Hub repaired your Hull.",
    },
    hub_fuel: {
      label: "Refuel Canisters",
      requires: {},
      consumes: [
        {
          res: "flux",
          amount: (s, c, d) =>
            Math.max(
              1,
              c.HUB_FUEL_BASE_COST + s.engineTier * c.HUB_FUEL_TIER_COST + d.hubCostDelta,
            ),
        },
      ],
      produces: [
        {
          res: "fuel",
          amount: (s, c) =>
            (c.TRAVEL_BASE_FUEL_COST + s.engineTier * c.TRAVEL_TIER_MULT) *
            c.HUB_FUEL_JUMPS_RESTORED,
        },
      ],
      logSuccess: "Purchased Crucible-calibrated Fuel canisters.",
    },
  };

  return deepFreeze<GameData>({
    config,
    audio: {
      chargeRumbleStartFreq: 55,
      chargeRumbleEndFreq: 360,
      chargeBandpassStartFreq: 200,
      chargeBandpassEndFreq: 3600,
      chargeBandpassQ: 4,
      chargeWhistleStartFreq: 220,
      chargeWhistleEndFreq: 1300,
      chimeNoteStart: 587.33,
      chimeNoteEnd: 880,
      dialogueChimeFreq: 523.25,
      LOG_AUDIO_EXPONENT: 2.0,
    },
    runway: ["hub", "res", "res", "hunt", "hub"],
    sectorPoolCounts: { res: 3, hunt: 3, maze: 3 },
    resources: {
      hull: "Hull",
      fuel: "Fuel",
      energy: "EN",
      flux: "Flux",
      rep: "Rep",
      engineTier: "Eng Tier",
      weaponTier: "Wpn Tier",
      module: "module",
      carriage: "carriage",
    },
    phases,
    transitions: {
      START: ["IDLE", "DIALOGUE"],
      IDLE: ["DIALOGUE", "ENCOUNTER", "NAVIGATING", "JUMPING", "DEAD", "STRANDED", "IDLE"],
      DIALOGUE: ["IDLE", "DEAD", "STRANDED"],
      ENCOUNTER: [
        "IDLE",
        "DIALOGUE",
        "YARD_ROOT",
        "MISSION_BOARD",
        "DEAD",
        "STRANDED",
        "NAVIGATING",
        "JUMPING",
      ],
      YARD_ROOT: ["YARD_CATEGORY", "ENCOUNTER"],
      YARD_CATEGORY: ["YARD_ROOT"],
      MISSION_BOARD: ["IDLE", "ENCOUNTER"],
      NAVIGATING: ["JUMPING", "IDLE", "DEAD", "STRANDED"],
      JUMPING: ["IDLE", "DIALOGUE", "DEAD", "STRANDED"],
      DEAD: [],
      STRANDED: [],
    },
    permissions: {
      START: { explore: false, travel: false, forge: false },
      IDLE: { explore: true, travel: true, forge: true },
      DIALOGUE: { explore: false, travel: false, forge: false },
      ENCOUNTER: { explore: false, travel: true, forge: true },
      YARD_ROOT: { explore: false, travel: false, forge: false },
      YARD_CATEGORY: { explore: false, travel: false, forge: false },
      MISSION_BOARD: { explore: false, travel: false, forge: false },
      NAVIGATING: { explore: false, travel: false, forge: false },
      JUMPING: { explore: false, travel: false, forge: false },
      DEAD: { explore: false, travel: false, forge: false },
      STRANDED: { explore: false, travel: false, forge: false },
    },
    dom,
    cutscenes: {},
    text,
    procedural: {
      adjectives: [
        "Crimson",
        "Fractured",
        "Clockwork",
        "Overgrown",
        "Frozen",
        "Neon",
        "Shattered",
        "Eldritch",
        "Rusting",
      ],
      nouns: {
        hub: ["Depot", "Bazaar", "Nexus", "Sanctuary", "Haven"],
        hunt: ["Wilds", "Expanse", "Tundra", "Jungle", "Dominion"],
        res: ["Wastes", "Quarry", "Nebula", "Crags", "Fields"],
        maze: ["Catacombs", "Labyrinth", "Spire", "Ruins", "Abyss"],
      },
      themes: {
        Crimson: {
          primary: "#e32649",
          secondary: "#ff6f41",
          glyph: "♨",
          bg: "#120407",
        },
        Fractured: {
          primary: "#73acce",
          secondary: "#f0f3ff",
          glyph: "✴",
          bg: "#080a0f",
        },
        Clockwork: {
          primary: "#de9314",
          secondary: "#fdc63c",
          glyph: "⚙",
          bg: "#120d04",
        },
        Overgrown: {
          primary: "#26b068",
          secondary: "#85d964",
          glyph: "❦",
          bg: "#031109",
        },
        Frozen: {
          primary: "#38acd8",
          secondary: "#b9ddfe",
          glyph: "❄",
          bg: "#030c14",
        },
        Neon: {
          primary: "#f6338d",
          secondary: "#04deea",
          glyph: "❖",
          bg: "#0a0317",
        },
        Shattered: {
          primary: "#9885d0",
          secondary: "#dfa4cc",
          glyph: "✸",
          bg: "#0b0813",
        },
        Eldritch: {
          primary: "#9341df",
          secondary: "#6ee7b7",
          glyph: "🜏",
          bg: "#0a0314",
        },
        Rusting: {
          primary: "#cf5b20",
          secondary: "#f6954b",
          glyph: "☵",
          bg: "#120804",
        },
      },
      defaultTheme: {
        primary: "#73acce",
        secondary: "#f0f3ff",
        glyph: "𖣠",
        bg: "#080a0f",
      },
    },
    nodes: {
      hub: {
        id: "hub",
        label: "Mission Hub",
        desc: "A safe depot. Open it to trade, repair, or take contracts.",
        exploreCost: 1,
        isHub: true,
        // Contracts live on the Mission Board; the hub itself is services.
        actions: ["hub_mission", "hub_yard", "hub_rest", "hub_fuel"],
      },
      hunt: {
        id: "hunt",
        label: "Wilds",
        desc: "Movement in the mist. Beasts are nesting near the rails.",
        exploreCost: 1,
        isHub: false,
        actions: ["hunt_solitary", "hunt_pack", "hunt_deep"],
      },
      res: {
        id: "res",
        label: "Supply Site",
        desc: "Vapors and veins of Flux in the rock.",
        exploreCost: 1,
        isHub: false,
        actions: ["res_siphon", "res_harvest", "res_drill"],
      },
      maze: {
        id: "maze",
        label: "Ruins",
        desc: "Old Train cars and spatial tears. Dangerous, but full of salvage.",
        exploreCost: 1,
        isHub: false,
        actions: ["maze_blast", "maze_map_fuel", "maze_map_flux"],
      },
    },
    difficulties,
    yard,
    // Empty steps = an instant contract; steps = a route that pays at the next hub.
    missions: {
      supply_delivery: {
        id: "supply_delivery",
        label: "Supply Delivery",
        desc: "Run supplies to the next station.",
        repReq: 0,
        costFuel: 2,
        steps: [],
        rewardFlux: 2,
        rewardRep: 1,
      },
      vip_escort: {
        id: "vip_escort",
        label: "VIP Escort Contract",
        desc: "A paying passenger needs a safe road.",
        repReq: 2,
        costFuel: 5,
        steps: [],
        rewardFlux: 4,
        rewardRep: 1,
        requiresCarriages: [yard.passenger!.name],
      },
      supply_run: {
        id: "supply_run",
        label: "The Old Supply Line",
        desc: "Ride the abandoned supply line to the next hub.",
        repReq: 0,
        costFuel: 0,
        // Four steps fit every hub-to-hub gap, including the short one after the runway.
        steps: ["res", "hunt", "res", "hunt"],
        rewardFlux: 8,
        rewardRep: 1,
      },
      relic_run: {
        id: "relic_run",
        label: "Relic Run",
        desc: "The Archive pays well for what is buried in the ruins.",
        repReq: 5,
        costFuel: 0,
        steps: ["maze", "hunt", "maze", "res"],
        rewardFlux: 24,
        rewardRep: 2,
      },
      long_haul: {
        id: "long_haul",
        label: "Long Haul",
        desc: "A sealed cargo that only a trusted conductor may carry.",
        repReq: 10,
        costFuel: 0,
        steps: ["hunt", "maze", "hunt", "maze"],
        rewardFlux: 36,
        rewardRep: 3,
      },
    },
    actions,
  });
}

/* ========================================================
          DIORAMA PIPELINE (BRIDGE TO ARTWORK-BROWSER.HTML)
          ======================================================== */
