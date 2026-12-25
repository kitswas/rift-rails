import type { ChapterState, JournalPage, RealmRequest } from "./requests";

// Open plugin ids: baseline strings remain usable, plugins can add more.
export type DimId = string;
export type NodeId = string;
export type ActionId = string;
export type YardKey = string;
export type CutsceneId = string;
export type ThemeId = string;
export type MissionId = string;
export type Phase = string;

/**
 * A deeply read-only view of content data: every property and index
 * signature becomes readonly, arrays become readonly arrays (tuples keep
 * their length and element types), and functions are left untouched.
 *
 * This is a view, not a guarantee: TypeScript ignores `readonly` when
 * checking assignability, so a DeepReadonly value can be passed where the
 * mutable type is expected and mutated through that alias, and
 * Object.assign/Reflect.set still mutate it. It only prevents writes typed
 * directly against the deep-readonly value. It does not protect mutable
 * built-ins (Map, Set, Date) or `any`.
 */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

/** Numeric voyage resources an action rule may adjust. */
export const NUMERIC_RESOURCES = ["hull", "fuel", "energy", "flux", "rep"] as const;
export type NumericResource = (typeof NUMERIC_RESOURCES)[number];

export function isNumericResource(value: unknown): value is NumericResource {
  return typeof value === "string" && (NUMERIC_RESOURCES as readonly string[]).includes(value);
}

/** Equipment slots a yard item can occupy. */
export type StringResource = "module" | "carriage";

/** Any field of the saved voyage state; requires gates may name any of them. */
export type ResourceKey = keyof SaveState;
export type TierKey = "engineTier" | "weaponTier";

/** Player-chosen difficulty. Standard is the unmodified game. */
export type DifficultyId = "easy" | "normal" | "hard";

export const DIFFICULTY_IDS = ["easy", "normal", "hard"] as const;

/** Standard difficulty: what an unset or unknown id resolves to. */
export const DEFAULT_DIFFICULTY_ID: DifficultyId = "normal";

export function isDifficultyId(value: unknown): value is DifficultyId {
  return typeof value === "string" && (DIFFICULTY_IDS as readonly string[]).includes(value);
}

/**
 * Overrides applied to a Voyage. Omitted fields keep the content config
 * defaults, so Standard is the untouched game.
 */
export interface DifficultyPreset {
  id: DifficultyId;
  label: string;
  /** One-line identity shown under the preset name. */
  identity?: string;
  startFuel?: number;
  startHull?: number;
  /** Added to every hunt win rate, e.g. -0.1 makes fights harder. */
  huntWinRateDelta?: number;
  /** Added to Hull damage from hazards and failed hunts before Exoplating. */
  hullDamageDelta?: number;
  /** Added to Mission Hub service Flux costs (repairs and fuel canisters). */
  hubCostDelta?: number;
  /** Added to the Burner's Hull plating cost. */
  burnerHullCostDelta?: number;
  /** Overrides the non-hub sector bag counts between Mission Hubs. */
  sectorPoolCounts?: Partial<Record<DimId, number>>;
}

/** Fully resolved difficulty modifiers: every field is concrete. */
export interface DifficultyRules {
  readonly id: DifficultyId;
  readonly startFuel: number;
  readonly startHull: number;
  readonly huntWinRateDelta: number;
  readonly hullDamageDelta: number;
  readonly hubCostDelta: number;
  readonly burnerHullCostDelta: number;
  readonly sectorPoolCounts: Partial<Record<DimId, number>>;
}

export interface Trajectory {
  id: DimId;
  name: string;
  returnId: string | null;
}

/** A board offering: fixed node sequence gated by standing, pays on the hub. */
export interface MissionDefinition {
  id: MissionId;
  label: string;
  desc: string;
  repReq: number;
  /** Fuel paid on acceptance; 0 for story routes. */
  costFuel: number;
  /** Empty for an instant contract; otherwise a fixed hub-to-hub route. */
  steps: string[];
  rewardFlux: number;
  rewardRep: number;
  /** Pay once per voyage; the board stops listing it after payout. */
  once?: boolean;
  /** Carriages that must be installed to accept; also locked while active. */
  requiresCarriages?: string[];
}

/** A hub-to-hub storyline route: fixed node steps plus the next step to visit. */
export interface MissionRoute {
  id: string;
  label: string;
  steps: string[];
  index: number;
  rewardFlux: number;
  rewardRep: number;
  once?: boolean;
}

export interface SaveState {
  phase: Phase;
  jumpCount: number;
  sectorBag: string[];
  mission: MissionRoute | null;
  completedMissions: string[];
  hull: number;
  fuel: number;
  flux: number;
  rep: number;
  energy: number;
  engineTier: number;
  weaponTier: number;
  modules: string[];
  carriages: string[];
  dimId: DimId;
  dimName: string;
  targetDimId: string | null;
  targetDimName: string | null;
  navChoices: Trajectory[];
  yardCat: string | null;
  seenCutscenes: string[];
  storyProgress: Record<string, StoryProgress>;
  isSurveyed: boolean;
  pluginState: Record<string, unknown>;
  difficulty: DifficultyId;
  /** Set while a standalone tutorial voyage is running; never resumed as a tutorial. */
  tutorialInProgress: boolean;
  /** Open/resolved request for the current non-Hub Realm; null at Hubs and in tutorial. */
  realmRequest: RealmRequest | null;
  /** Open Hub-to-Hub chapter; null before the first draw and after Hub close. */
  chapter: ChapterState | null;
  /** Closed chapters turned into scrapbook pages; persists per Voyage. */
  journal: JournalPage[];
}

export interface SerializedVoyage {
  jumpCount: number;
  sectorBag: string[];
  mission: MissionRoute | null;
  completedMissions?: string[];
  hull: number;
  fuel: number;
  flux: number;
  rep: number;
  energy: number;
  engineTier: number;
  weaponTier: number;
  modules: string[];
  carriages: string[];
  dimId: DimId;
  dimName: string;
  isSurveyed: boolean;
  seenCutscenes: string[];
  storyProgress: Record<string, StoryProgress>;
  pluginState: Record<string, unknown>;
  difficulty?: DifficultyId;
  tutorialInProgress?: boolean;
  /** Optional: old archives omit it and restore to null (see voyageSave). */
  realmRequest?: RealmRequest | null;
  /** Optional: old archives omit it and restore to null (see voyageSave). */
  chapter?: ChapterState | null;
  /** Optional: old archives omit it and restore to [] (see voyageSave). */
  journal?: JournalPage[];
}

export interface StoryProgress {
  status: "active" | "complete";
  nodeId: string;
  waiting: boolean;
  trace: { nodeId: string; choiceId: string }[];
}

export interface StoryTraceEntry {
  nodeId: string;
  choiceId: string;
  actor: string;
  verb: string;
  target: string;
  outcome: string;
  choiceLabel: string;
}

export interface CutsceneBeat {
  text: string;
  choiceA: string;
  choiceB: string;
}

export interface Cutscene {
  id: CutsceneId;
  beats: CutsceneBeat[];
  logSummary?: string;
}

export interface NavChoice {
  id: DimId;
  name: string;
}

export type GameConfig = {
  MAX_HULL: number;
  START_FUEL: number;
  START_ENERGY: number;
  MAX_TIER: number;
  DEATH_HULL_THRESHOLD: number;
  CRITICAL_HULL_THRESHOLD: number;
  TRAVEL_BASE_FUEL_COST: number;
  TRAVEL_TIER_MULT: number;
  FORGE_BASE_FLUX_COST: number;
  BURNER_PLATING_HULL_COST: number;
  BURNER_PLATING_FUEL: number;
  BURNER_PART_FUEL_DIVISOR: number;
  EXO_DMG_MULT: number;
  GREENHOUSE_FUEL_YIELD: number;
  HUNT_SOLITARY_ENERGY: number;
  HUNT_SOLITARY_WIN_RATE: number;
  HUNT_SOLITARY_MAX_CHANCE: number;
  HUNT_SOLITARY_FLUX: number;
  HUNT_SOLITARY_FUEL: number;
  HUNT_SOLITARY_HULL_DMG: number;
  HUNT_PACK_ENERGY: number;
  HUNT_PACK_WIN_RATE: number;
  HUNT_PACK_MAX_CHANCE: number;
  HUNT_PACK_FLUX: number;
  HUNT_DEEP_ENERGY: number;
  HUNT_DEEP_WIN_RATE: number;
  HUNT_DEEP_MAX_CHANCE: number;
  HUNT_DEEP_FLUX: number;
  HUNT_DEEP_FUEL: number;
  HUNT_DEEP_HULL_DMG: number;
  HUNT_DEEP_WPN_REQ: number;
  RES_SIPHON_ENERGY: number;
  RES_SIPHON_FUEL: number;
  RES_HARVEST_ENERGY: number;
  RES_HARVEST_FLUX: number;
  RES_DRILL_ENERGY: number;
  RES_DRILL_HULL_DMG: number;
  RES_DRILL_FLUX: number;
  MAZE_BLAST_ENERGY: number;
  MAZE_BLAST_BASE_DMG: number;
  MAZE_BLAST_TIER_REDUC: number;
  MAZE_BLAST_FLUX: number;
  MAZE_MAP_ENERGY: number;
  MAZE_MAP_FUEL_YIELD: number;
  MAZE_MAP_FLUX_YIELD: number;
  HUB_REST_FLUX_COST: number;
  HUB_REST_HULL_YIELD: number;
  HUB_FUEL_BASE_COST: number;
  HUB_FUEL_TIER_COST: number;
  HUB_FUEL_JUMPS_RESTORED: number;

  WAYPOINT_HUB_INTERVAL: number;
  JUMP_CHARGE_MS: number;
  JUMP_TOTAL_MS: number;
  FX_STAR_COUNT: number;
  FX_VIBRATE_PATTERN: readonly number[];
};

export interface AudioConfig {
  chargeRumbleStartFreq: number;
  chargeRumbleEndFreq: number;
  chargeBandpassStartFreq: number;
  chargeBandpassEndFreq: number;
  chargeBandpassQ: number;
  chargeWhistleStartFreq: number;
  chargeWhistleEndFreq: number;
  chimeNoteStart: number;
  chimeNoteEnd: number;
  dialogueChimeFreq: number;
  LOG_AUDIO_EXPONENT: number;
}

export interface ProceduralTheme {
  key?: string;
  primary: string;
  secondary: string;
  glyph: string;
  bg: string;
}

export interface NodeDefinition {
  id: NodeId;
  label: string;
  desc: string;
  exploreCost: number;
  isHub: boolean;
  actions: ActionId[];
}

export interface YardItem {
  name: string;
  type: StringResource;
  cost: number;
  desc: string;
  /** Extra module mounts a carriage adds while installed. */
  moduleSlots?: number;
  /** Protected starting carriage: never sold, swapped or burned. */
  base?: boolean;
}

export interface ActionRule {
  res: NumericResource;
  /** `d` is required: even a rule that ignores difficulty receives it. */
  amount: (s: SaveState, c: GameConfig, d: DifficultyRules) => number;
}

export interface GameAction {
  label: string;
  uiClass?: string;
  isMenu?: boolean;
  menuTarget?: Phase;
  requires: Partial<Record<ResourceKey, number | string>>;
  consumes: ActionRule[];
  produces?: ActionRule[];
  failConsumes?: ActionRule[];
  probability?: (s: SaveState, c: GameConfig, d: DifficultyRules) => number;
  logSuccess?: string;
  logFail?: string;
}

export interface TextStrings {
  initLog: string;
  lblForge: string;
  lblNavTitle: string;
  btnIgnite: string;
  btnContinue: (jump: number) => string;
  btnContinueEmpty: string;
  btnNewGame: string;
  formatVoyageRecord: (best: number, voyages: number) => string;
  noneState: string;
  formatTier: (val: number) => string;
  formatPct: (val: number) => string;
  formatStatPair: (val: number, max: number) => string;
  formatDimName: (name: string) => string;
  formatDimType: (type: string) => string;
  formatSectorWaypoint: (jump: number) => string;
  exploreName: (isHub: boolean) => string;
  btnExploreClosed: (cost: number) => string;
  btnExploreHub: (cost: number) => string;
  formatCutsceneProgress: (beat: number, total: number) => string;
  formatChainLine: (actor: string, verb: string, target: string, outcome: string) => string;
  btnJump: (cost: number) => string;
  burnerTitle: string;
  btnBurnPlating: (costPct: number, fuel: number) => string;
  btnBurnModule: (itemName: string, fuel: number) => string;
  btnBurnCarriage: (itemName: string, fuel: number) => string;
  forgeEngineName: string;
  forgeWeaponName: string;
  forgeEngineDesc: (jumpCost: number) => string;
  forgeLowFuel: (nextJumpCost: number) => string;
  forgeWeaponDesc: string;
  forgeMaxed: string;
  btnYardModules: string;
  btnYardCarriages: string;
  btnYardLeave: string;
  btnYardBack: string;
  btnMissionLeave: string;
  missionItemLabel: (label: string, desc: string, flux: number, rep: number) => string;
  missionLockedNote: (label: string, repReq: number) => string;
  logMissionStart: (label: string) => string;
  yardItemLabelMenu: (name: string, desc: string, cost: number) => string;
  yardReplaceWarning: (currentEq: string) => string;
  yardOwned: string;
  logYardPurchase: (name: string) => string;
  logLocEnter: (name: string, label: string, jump: number) => string;
  logEncounterTitle: (label: string, desc: string) => string;
  logGreenhouse: (yieldAmount: number) => string;
  logYardRemoved: (name: string) => string;
  outfitReplaceCarriageTitle: (itemName: string) => string;
  outfitOverflowModuleTitle: (itemName: string) => string;
  outfitCancel: string;
  formatModuleCapacity: (modules: readonly string[], capacity: number) => string;
  formatCarriageCapacity: (carriages: readonly string[], capacity: number) => string;
  logMissionComplete?: (label: string, flux: number, rep: number) => string;
  logMissionAbandoned?: (label: string) => string;
  logMissionStep?: (label: string, done: number, total: number) => string;
  logBurnPlating: (fuel: number) => string;
  logBurnPart: (itemName: string, fuel: number) => string;
  logDead: string;
  logStranded: string;
  formatActionBtn: (
    label: string,
    costStrs: string[],
    prodStrs: string[],
    reqStrs?: string[],
    noteStrs?: string[],
  ) => string;
  formatResVal: (val: number, resName: string) => string;
  formatChance: (pct: number) => string;
  formatFail: (strs: string[]) => string;
  wreckTitleDead: string;
  wreckTitleStranded: string;
  btnNewVoyage: string;
  formatWreckBuild: (engineTier: number, weaponTier: number, gear: string[]) => string;
  wreckKicker: string;
  briefTitle: string;
  briefClueLabel: string;
  traitMarkLabel: string;
  formatBriefProblem: (problem: string) => string;
  briefStepLabel: string;
  briefResolvedLabel: string;
  journalTitle: string;
  journalKicker: string;
  formatJournalChapter: (n: number) => string;
  formatJournalPage: (n: number, total: number) => string;
  journalPrev: string;
  journalNext: string;
  journalOpen: string;
  journalNavLabel: string;
  journalEmpty: string;
  journalEmptyHint: string;
  formatProblemTag: (tag: string) => string;
  btnChapterContinue: string;
  formatChapterPremise: (realm: string, waypoint: string) => string;
  chapterCloseResolved: string;
  chapterCloseUnresolved: string;
  journalRowWaypoint: string;
  journalRowProblem: string;
  journalRowSteps: string;
  journalRowRealm: string;
  journalRowDifficulty: string;
  formatJournalSteps: (resolved: number, total: number) => string;
}

/** Canonical phase names. Every consumer reads this record; none re-defaults it. */
export interface GamePhaseNames {
  start: Phase;
  idle: Phase;
  dialogue: Phase;
  encounter: Phase;
  navigating: Phase;
  jumping: Phase;
  dead: Phase;
  stranded: Phase;
  yard_root: Phase;
  yard_category: Phase;
  mission_board: Phase;
}

/** Fixed CSS class dictionary; known keys are always present. */
export interface DomClasses {
  logEntry: string;
  logSystem: string;
  logHelp: string;
  logEvent: string;
  logSuccess: string;
  logDamage: string;
  logLore: string;
  lockedUI: string;
  btnEnergy: string;
  btnSuccess: string;
  btnAction: string;
  btnTravel: string;
  btnBurner: string;
  btnNewGame: string;
  screenShake: string;
  chromaticFlash: string;
  fxActive: string;
  tutorialHighlight: string;
  contextualCue: string;
}

export interface GameData {
  config: GameConfig;
  audio: AudioConfig;
  runway: DimId[];
  sectorPoolCounts: Partial<Record<DimId, number>>;
  resources: Record<string, string>;
  phases: GamePhaseNames;
  transitions: Record<string, Phase[]>;
  permissions: Record<string, { explore: boolean; travel: boolean; forge: boolean }>;
  dom: {
    classes: DomClasses;
    ids: Record<string, string>;
  };
  cutscenes: Record<CutsceneId, Cutscene>;
  text: TextStrings;
  procedural: {
    adjectives: string[];
    nouns: Record<DimId, string[]>;
    themes: Record<string, ProceduralTheme>;
    defaultTheme: ProceduralTheme;
  };
  nodes: Record<NodeId, NodeDefinition>;
  yard: Record<YardKey, YardItem>;
  missions: Record<MissionId, MissionDefinition>;
  actions: Record<ActionId, GameAction>;
  difficulties: Record<DifficultyId, DifficultyPreset>;
}

export interface MotionEntry {
  value: number;
  target: number;
  velocity: number;
  stiffness?: number;
  damping?: number;
  update?: (value: number, done?: number) => void;
  active?: boolean;
  last?: number;
}

export const AMBIENT_MODES = [
  "rails",
  "telemetry",
  "rift-drift",
  "waypoint-pulse",
  "event-horizon",
  "none",
] as const;

export type AmbientMode = (typeof AMBIENT_MODES)[number];

export function isAmbientMode(value: unknown): value is AmbientMode {
  return typeof value === "string" && (AMBIENT_MODES as readonly string[]).includes(value);
}

export interface AudioPrefs {
  mode?: AmbientMode;
  ambientSlider?: number;
  sfxSlider?: number;
  muted?: boolean;
}

export interface StateHook {
  onEnter?: () => void;
  onExit?: () => void;
}
