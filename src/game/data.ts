import type { GameConfig, GameData, SaveState } from "./types";
export const GAME_DATA: GameData = {
  config: {
    MAX_HULL: 100,
    START_FUEL: 50,
    START_ENERGY: 2,
    MAX_TIER: 3,
    DEATH_HULL_THRESHOLD: 0,
    CRITICAL_HULL_THRESHOLD: 30,

    TRAVEL_BASE_FUEL_COST: 15,
    TRAVEL_TIER_MULT: 10,
    FORGE_BASE_FLUX_COST: 75,
    DESPERATE_HULL_COST: 10,
    DESPERATE_FUEL_YIELD: 20,

    EXO_DMG_MULT: 0.7,
    GREENHOUSE_FUEL_YIELD: 8,
    GOBLIN_HULL_YIELD: 5,
    ORC_WPN_BONUS: 1,

    HUNT_WPN_MULT: 0.2,

    HUNT_SOLITARY_ENERGY: 1,
    HUNT_SOLITARY_WIN_RATE: 0.6,
    HUNT_SOLITARY_FLUX: 30,
    HUNT_SOLITARY_FUEL: 15,
    HUNT_SOLITARY_HULL_DMG: 20,

    HUNT_PACK_ENERGY: 2,
    HUNT_PACK_WIN_RATE: 0.5,
    HUNT_PACK_FLUX: 60,

    HUNT_DEEP_ENERGY: 2,
    HUNT_DEEP_WIN_RATE: 0.3,
    HUNT_DEEP_FLUX: 90,
    HUNT_DEEP_FUEL: 25,
    HUNT_DEEP_HULL_DMG: 40,
    HUNT_DEEP_WPN_REQ: 2,

    RES_SIPHON_ENERGY: 1,
    RES_SIPHON_FUEL: 25,
    RES_HARVEST_ENERGY: 1,
    RES_HARVEST_FLUX: 30,
    RES_DRILL_ENERGY: 2,
    RES_DRILL_HULL_DMG: 15,
    RES_DRILL_FLUX: 60,

    MAZE_BLAST_ENERGY: 1,
    MAZE_BLAST_BASE_DMG: 30,
    MAZE_BLAST_TIER_REDUC: 5,
    MAZE_BLAST_FLUX: 40,
    MAZE_MAP_ENERGY: 1,
    MAZE_MAP_FUEL_YIELD: 30,
    MAZE_MAP_FLUX_YIELD: 50,

    HUB_REST_FLUX_COST: 20,
    HUB_REST_HULL_YIELD: 30,

    HUB_FUEL_BASE_COST: 20,
    HUB_FUEL_TIER_COST: 10,
    HUB_FUEL_JUMPS_RESTORED: 2,

    HUB_EASY_FUEL_COST: 10,
    HUB_EASY_FLUX_YIELD: 35,
    HUB_EASY_REP_YIELD: 1,
    HUB_HARD_REP_REQ: 2,
    HUB_HARD_FUEL_COST: 25,
    HUB_HARD_FLUX_YIELD: 100,

    WAYPOINT_HUB_INTERVAL: 10,

    JUMP_CHARGE_MS: 900,
    JUMP_TOTAL_MS: 1250,
    // Waypoint cutscene after which Master Corvus has disembarked.
    CORVUS_FINAL_CUTSCENE: "corvus-tutorial:wp5",
    FX_STAR_COUNT: 220,
    FX_VIBRATE_PATTERN: [35, 45, 100],
  },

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
    crew: "crew",
  },

  phases: {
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
  },

  transitions: {
    START: ["IDLE", "DIALOGUE"],
    IDLE: ["DIALOGUE", "ENCOUNTER", "NAVIGATING", "JUMPING", "DEAD", "STRANDED", "IDLE"],
    DIALOGUE: ["IDLE", "DEAD", "STRANDED"],
    ENCOUNTER: ["IDLE", "DIALOGUE", "YARD_ROOT", "DEAD", "STRANDED", "NAVIGATING", "JUMPING"],
    YARD_ROOT: ["YARD_CATEGORY", "ENCOUNTER"],
    YARD_CATEGORY: ["YARD_ROOT"],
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
    NAVIGATING: { explore: false, travel: false, forge: false },
    JUMPING: { explore: false, travel: false, forge: false },
    DEAD: { explore: false, travel: false, forge: false },
    STRANDED: { explore: false, travel: false, forge: false },
  },

  dom: {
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
      btnDesperate: "btn-desperate",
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
      wreckTitle: "wreck-title",
      wreckCause: "wreck-cause",
      wreckWaypoint: "wreck-waypoint",
      wreckBuild: "wreck-build",
      wreckResources: "wreck-resources",
      btnNewVoyage: "btn-new-voyage",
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
      eqCrew: "equip-crew",
      btnExplore: "btn-explore",
      btnTravel: "btn-travel",
      btnDesperate: "btn-desperate",
      btnIgnite: "btn-ignite",
      btnStartFresh: "btn-start-fresh",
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
  },

  cutscenes: {},

  text: {
    initLog: "The Crucible Engine hums to life. The rails stretch into infinity.",
    lblForge: "Train Improvements",
    lblNavTitle: "Choose your path",
    btnIgnite: "Begin Voyage",
    btnContinue: (jump) => `Continue Voyage (Waypoint ${jump})`,
    btnContinueEmpty: "Continue Voyage",
    btnNewGame: "New Game",
    cueExplore: "SURVEY: Spend Energy to see what you can do here.",
    cueScout: "SCOUT: Check Sensors before you act.",
    cueTravel: "RIFT JUMP: Spend Fuel to leave this Realm when Energy runs out.",
    cueForge: "IMPROVE: Spend Flux to improve the Train.",
    cueYard: "DEPOT: Visit the depot master at a Mission Hub to outfit the Train.",
    cueInspect: "INSPECT: Select a HUD stat to learn what it means.",
    noneState: "None",
    formatTier: (val) => `Tier ${val}`,
    formatPct: (val) => `${val}%`,
    formatStatPair: (val, max) => `${val} / ${max}`,
    formatDimName: (name) => `Realm: The ${name}`,
    formatDimType: (type) => `Type: ${type}`,
    formatSectorWaypoint: (jump) => `Waypoint ${jump}`,
    exploreName: (isHub) => (isHub ? "Open the depot" : "Survey Realm"),
    btnExploreClosed: (cost) => `${GAME_DATA.text.exploreName(false)} (-${cost} EN)`,
    btnExploreHub: (cost) => `${GAME_DATA.text.exploreName(true)} (-${cost} EN)`,
    formatCutsceneProgress: (beat, total) => `Beat ${beat} of ${total}`,
    formatChainLine: (actor, verb, target, outcome) => `${actor} ${verb} ${target}: ${outcome}`,
    btnJump: (cost) => `Rift Jump (-${cost} Fuel)`,
    btnDesperate: (cost, yieldAmount) => `Desperate Measure (-${cost}% Hull, +${yieldAmount} Fuel)`,
    btnForgeEngine: (cost, tierMult, nextJumpCost, curFuel) => {
      let label = `Improve Crucible Engine (${cost} Flux)\n[+1 Max Energy, +${tierMult} jump cost]`;
      if (curFuel < nextJumpCost) {
        label += `\n[LOW FUEL WARNING: Jump will cost ${nextJumpCost}]`;
      }
      return label;
    },
    btnForgeWeapon: (cost) => `Improve Weapon Tier (${cost} Flux)\n[+20% chance to win fights]`,
    btnApexEngine: "Crucible Engine maxed",
    btnApexWeapon: "Weapon Tier maxed",

    btnYardModules: "Browse Modules",
    btnYardCarriages: "Browse Carriages",
    btnYardCrew: "Browse Crew",
    btnYardLeave: "Leave the depot",
    btnYardBack: "Back to Categories",
    yardItemLabelMenu: (name, desc, cost) => `${name} - ${cost} Flux\n(${desc})`,
    yardReplaceWarning: (currentEq) => `[WARNING: Replaces ${currentEq}]`,
    yardOwned: `[ALREADY INSTALLED]`,
    logYardPurchase: (name) => `Installed: ${name}.`,

    logLocEnter: (name, label, jump) =>
      `Rift Jump #${jump} complete. Arrived at The ${name}: ${label}`,
    logEncounterTitle: (label, desc) => `<b>${label}:</b> ${desc}`,
    logGreenhouse: (yieldAmount) => `Greenhouse made +${yieldAmount} Fuel.`,
    logGoblin: (yieldAmount) => `Goblin Engineer repaired +${yieldAmount}% Hull.`,
    logDesperate: "DESPERATE MEASURE: Turned Hull into Fuel.",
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
    formatWreckResources: (hull, fuel, flux, rep) =>
      `Hull ${hull}% · Fuel ${fuel} · Flux ${flux} · Rep ${rep}`,
  },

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
      desc: "A safe depot. Open it to trade, hire crew, or take contracts.",
      exploreCost: 1,
      isHub: true,
      actions: ["hub_yard", "hub_rest", "hub_fuel", "hub_quest_easy", "hub_quest_hard"],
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

  difficulties: {
    // Normal carries no overrides: it is the game exactly as configured.
    normal: { id: "normal", label: "Normal" },
    easy: {
      id: "easy",
      label: "Easy",
      startFuel: 65,
      startHull: 100,
      huntWinRateDelta: 0.1,
    },
    hard: {
      id: "hard",
      label: "Hard",
      startFuel: 35,
      startHull: 70,
      huntWinRateDelta: -0.1,
    },
  },

  yard: {
    astro: {
      name: "Astrolabe",
      type: "module",
      cost: 50,
      desc: "Lets you choose your path when the rails split during a Rift Jump.",
    },
    exo: {
      name: "Exoplating",
      type: "module",
      cost: 120,
      desc: "All Hull damage is reduced by 30%.",
    },
    map: {
      name: "Dimensional Map",
      type: "module",
      cost: 150,
      desc: "Lets you salvage ruins without taking damage.",
    },
    green: {
      name: "Greenhouse",
      type: "carriage",
      cost: 180,
      desc: "Makes Fuel after every Rift Jump.",
    },
    orc: {
      name: "Orc Gunner",
      type: "crew",
      cost: 200,
      desc: "Adds +1 to your Weapon Tier.",
    },
    goblin: {
      name: "Goblin Engineer",
      type: "crew",
      cost: 220,
      desc: "Repairs a little Hull after every Rift Jump.",
    },
  },
  actions: {} as GameData["actions"],
};

const calcEffectiveWeaponTier = (s: SaveState, c: GameConfig): number =>
  s.weaponTier + (s.crew === GAME_DATA.yard.orc!.name ? c.ORC_WPN_BONUS : 0);

/** Difficulty shifts every hunt roll; Normal has no delta. */
const calcHuntWinDelta = (s: SaveState): number =>
  GAME_DATA.difficulties[s.difficulty ?? "normal"]?.huntWinRateDelta ?? 0;

GAME_DATA.actions = {
  hub_yard: {
    label: "Visit the depot",
    uiClass: GAME_DATA.dom.classes.btnEnergy,
    isMenu: true,
    menuTarget: GAME_DATA.phases.yard_root,
    requires: {},
    consumes: [],
    produces: [],
  },
  res_siphon: {
    label: "Siphon Vapors",
    uiClass: GAME_DATA.dom.classes.btnEnergy,
    requires: {},
    consumes: [{ res: "energy", amount: (_s, c) => c.RES_SIPHON_ENERGY }],
    produces: [{ res: "fuel", amount: (_s, c) => c.RES_SIPHON_FUEL }],
    logSuccess: "Siphoned vapors into Fuel.",
  },
  res_harvest: {
    label: "Safe Harvest",
    uiClass: GAME_DATA.dom.classes.btnEnergy,
    requires: {},
    consumes: [{ res: "energy", amount: (_s, c) => c.RES_HARVEST_ENERGY }],
    produces: [{ res: "flux", amount: (_s, c) => c.RES_HARVEST_FLUX }],
    logSuccess: "Collected Flux from the local rock.",
  },
  res_drill: {
    label: "Deep Drill",
    uiClass: GAME_DATA.dom.classes.btnEnergy,
    requires: {},
    consumes: [
      { res: "energy", amount: (_s, c) => c.RES_DRILL_ENERGY },
      { res: "hull", amount: (_s, c) => c.RES_DRILL_HULL_DMG },
    ],
    produces: [{ res: "flux", amount: (_s, c) => c.RES_DRILL_FLUX }],
    logSuccess: "Drilling cracked the Hull, but found Flux.",
  },
  maze_blast: {
    label: "Forced Passage",
    uiClass: GAME_DATA.dom.classes.btnEnergy,
    requires: {},
    consumes: [
      { res: "energy", amount: (_s, c) => c.MAZE_BLAST_ENERGY },
      {
        res: "hull",
        amount: (s, c) =>
          Math.max(0, c.MAZE_BLAST_BASE_DMG - s.engineTier * c.MAZE_BLAST_TIER_REDUC),
      },
    ],
    produces: [{ res: "flux", amount: (_s, c) => c.MAZE_BLAST_FLUX }],
    logSuccess: "Blasted through the wreckage and took some Hull damage.",
  },
  maze_map_fuel: {
    label: "Extract Core [Map]",
    uiClass: GAME_DATA.dom.classes.btnSuccess,
    requires: { module: GAME_DATA.yard.map!.name },
    consumes: [{ res: "energy", amount: (_s, c) => c.MAZE_MAP_ENERGY }],
    produces: [{ res: "fuel", amount: (_s, c) => c.MAZE_MAP_FUEL_YIELD }],
    logSuccess: "Dimensional Map found a safe way to a Power Core.",
  },
  maze_map_flux: {
    label: "Extract Artifact [Map]",
    uiClass: GAME_DATA.dom.classes.btnSuccess,
    requires: { module: GAME_DATA.yard.map!.name },
    consumes: [{ res: "energy", amount: (_s, c) => c.MAZE_MAP_ENERGY }],
    produces: [{ res: "flux", amount: (_s, c) => c.MAZE_MAP_FLUX_YIELD }],
    logSuccess: "Dimensional Map found a safe path to an Eldritch Artifact.",
  },
  hunt_solitary: {
    label: "Engage Solitary Beast",
    uiClass: GAME_DATA.dom.classes.btnEnergy,
    requires: {},
    probability: (s, c) =>
      c.HUNT_SOLITARY_WIN_RATE +
      calcEffectiveWeaponTier(s, c) * c.HUNT_WPN_MULT +
      calcHuntWinDelta(s),
    consumes: [{ res: "energy", amount: (_s, c) => c.HUNT_SOLITARY_ENERGY }],
    produces: [
      { res: "flux", amount: (_s, c) => c.HUNT_SOLITARY_FLUX },
      { res: "fuel", amount: (_s, c) => c.HUNT_SOLITARY_FUEL },
    ],
    failConsumes: [{ res: "hull", amount: (_s, c) => c.HUNT_SOLITARY_HULL_DMG }],
    logSuccess: "The beast fell. Its crystal gave Fuel and Flux.",
    logFail: "The beast got through and damaged the Hull.",
  },
  hunt_pack: {
    label: "Ambush Wild Pack",
    uiClass: GAME_DATA.dom.classes.btnEnergy,
    requires: {},
    probability: (s, c) =>
      c.HUNT_PACK_WIN_RATE + calcEffectiveWeaponTier(s, c) * c.HUNT_WPN_MULT + calcHuntWinDelta(s),
    consumes: [{ res: "energy", amount: (_s, c) => c.HUNT_PACK_ENERGY }],
    produces: [{ res: "flux", amount: (_s, c) => c.HUNT_PACK_FLUX }],
    logSuccess: "Scattered the pack and collected Flux from their hides.",
    logFail: "The pack overwhelmed you, but the doors held. No Hull damage.",
  },
  hunt_deep: {
    label: "Big Beast Raid",
    uiClass: GAME_DATA.dom.classes.btnEnergy,
    requires: { weaponTier: GAME_DATA.config.HUNT_DEEP_WPN_REQ },
    probability: (s, c) =>
      c.HUNT_DEEP_WIN_RATE + calcEffectiveWeaponTier(s, c) * c.HUNT_WPN_MULT + calcHuntWinDelta(s),
    consumes: [{ res: "energy", amount: (_s, c) => c.HUNT_DEEP_ENERGY }],
    produces: [
      { res: "flux", amount: (_s, c) => c.HUNT_DEEP_FLUX },
      { res: "fuel", amount: (_s, c) => c.HUNT_DEEP_FUEL },
    ],
    failConsumes: [{ res: "hull", amount: (_s, c) => c.HUNT_DEEP_HULL_DMG }],
    logSuccess: "The big beast fell. Collected lots of Flux and Fuel.",
    logFail: "The big beast crushed the outer Hull.",
  },
  hub_rest: {
    label: "Dockyard Repairs",
    requires: {},
    consumes: [{ res: "flux", amount: (_s, c) => c.HUB_REST_FLUX_COST }],
    produces: [{ res: "hull", amount: (_s, c) => c.HUB_REST_HULL_YIELD }],
    logSuccess: "The Mission Hub repaired your Hull.",
  },
  hub_fuel: {
    label: "Refuel Canisters",
    requires: {},
    consumes: [
      {
        res: "flux",
        amount: (s, c) => c.HUB_FUEL_BASE_COST + s.engineTier * c.HUB_FUEL_TIER_COST,
      },
    ],
    produces: [
      {
        res: "fuel",
        amount: (s, c) =>
          (c.TRAVEL_BASE_FUEL_COST + s.engineTier * c.TRAVEL_TIER_MULT) * c.HUB_FUEL_JUMPS_RESTORED,
      },
    ],
    logSuccess: "Purchased Crucible-calibrated Fuel canisters.",
  },
  hub_quest_easy: {
    label: "Supply Delivery",
    requires: {},
    consumes: [{ res: "fuel", amount: (_s, c) => c.HUB_EASY_FUEL_COST }],
    produces: [
      { res: "flux", amount: (_s, c) => c.HUB_EASY_FLUX_YIELD },
      { res: "rep", amount: (_s, c) => c.HUB_EASY_REP_YIELD },
    ],
    logSuccess: "Delivered cargo supplies to the Mission Hub. Earned Flux and Reputation.",
  },
  hub_quest_hard: {
    label: "VIP Escort Contract",
    uiClass: GAME_DATA.dom.classes.btnAction,
    requires: { rep: GAME_DATA.config.HUB_HARD_REP_REQ },
    consumes: [{ res: "fuel", amount: (_s, c) => c.HUB_HARD_FUEL_COST }],
    produces: [{ res: "flux", amount: (_s, c) => c.HUB_HARD_FLUX_YIELD }],
    logSuccess: "High-value VIP transported safely. Received substantial Flux bounty.",
  },
};
/* ========================================================
          DIORAMA PIPELINE (BRIDGE TO ARTWORK-BROWSER.HTML)
          ======================================================== */
