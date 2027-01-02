// One codec for the persisted voyage shape. The field table is checked to
// cover every SerializedVoyage key, so adding a field is a single edit here.
import type { GameConfig, JournalPage, SaveState, SerializedVoyage, StoryProgress } from "./types";
import { DEFAULT_DIFFICULTY_ID, isDifficultyId } from "./types";
import { MAX_PERSISTED_RESOURCE } from "./resources";
import { clampNum, finiteNum, isFiniteNum, isRecord, isStringArray } from "./guards";
import {
  MAX_ARRAY_LEN,
  MAX_JOURNAL_PAGES,
  MAX_JOURNAL_REALM_CHARS,
  MAX_PLUGIN_FIELD_BYTES,
  MAX_PLUGIN_STATE_KEYS,
  MAX_STORY_KEYS,
  MAX_STORY_TRACE,
} from "./policy";

export interface VoyageSaveContext {
  /** Live state, used as the fallback for each malformed field. */
  current: SaveState;
  config: GameConfig;
  hasNode(id: string): boolean;
}

export interface VoyageSaveSource {
  /** The conduit owns the live sector bag. */
  sectorBag: string[];
}

interface FieldCodec<V> {
  validate(value: unknown): boolean;
  restore(value: unknown, ctx: VoyageSaveContext): V;
  pick(state: SaveState, source: VoyageSaveSource): V;
}

type VoyageField = keyof SerializedVoyage;
/** Indexed access adds undefined for optional fields; the codecs always return a value. */
type FieldValue<K extends VoyageField> = Exclude<SerializedVoyage[K], undefined>;
type VoyageFieldCodecs = { [K in VoyageField]-?: FieldCodec<FieldValue<K>> };
type VoyageValues = { [K in VoyageField]-?: FieldValue<K> };

function inRange(v: unknown, min: number, max: number): boolean {
  return isFiniteNum(v) && v >= min && v <= max;
}

function jsonBytes(v: unknown): number {
  try {
    return JSON.stringify(v)?.length ?? 0;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function isMissionRoute(v: unknown): boolean {
  if (!isRecord(v)) return false;
  if (typeof v["id"] !== "string" || v["id"].length > 100) return false;
  if (typeof v["label"] !== "string" || v["label"].length > 200) return false;
  if (!Array.isArray(v["steps"]) || v["steps"].length > 100) return false;
  if (!v["steps"].every((step) => typeof step === "string")) return false;
  if (!isFiniteNum(v["index"]) || v["index"] < 0) return false;
  if (!isFiniteNum(v["rewardFlux"]) || v["rewardFlux"] < 0) return false;
  if (!isFiniteNum(v["rewardRep"]) || v["rewardRep"] < 0) return false;
  return true;
}

function isStoryProgress(v: unknown): v is Record<string, StoryProgress> {
  if (!isRecord(v) || Object.keys(v).length > MAX_STORY_KEYS) return false;
  for (const [key, progress] of Object.entries(v)) {
    if (key.length > 100) return false;
    if (!isRecord(progress)) return false;
    if (
      progress["status"] !== "active" &&
      progress["status"] !== "complete" &&
      progress["status"] !== "abandoned"
    ) {
      return false;
    }
    if (typeof progress["nodeId"] !== "string" || progress["nodeId"].length > 32) return false;
    if (typeof progress["waiting"] !== "boolean") return false;
    if (!Array.isArray(progress["trace"]) || progress["trace"].length > MAX_STORY_TRACE) {
      return false;
    }
    if (
      !progress["trace"].every(
        (entry) =>
          isRecord(entry) &&
          typeof entry["nodeId"] === "string" &&
          typeof entry["choiceId"] === "string" &&
          entry["nodeId"].length <= 32 &&
          entry["choiceId"].length <= 32,
      )
    ) {
      return false;
    }
  }
  return jsonBytes(v) <= MAX_PLUGIN_FIELD_BYTES;
}

function isJournalPage(v: unknown): v is JournalPage {
  if (!isRecord(v)) return false;
  if (!isFiniteNum(v["chapter"]) || !Number.isInteger(v["chapter"]) || v["chapter"] < 0) {
    return false;
  }
  if (!isFiniteNum(v["waypoint"]) || !Number.isInteger(v["waypoint"]) || v["waypoint"] < 0) {
    return false;
  }
  if (typeof v["realm"] !== "string" || v["realm"].length > MAX_JOURNAL_REALM_CHARS) return false;
  return isDifficultyId(v["difficulty"]);
}

function cloneJournalPage(page: JournalPage): JournalPage {
  return {
    chapter: page.chapter,
    waypoint: page.waypoint,
    realm: page.realm,
    difficulty: page.difficulty,
  };
}

/** Drop malformed entries and keep the most recent bounded pages. */
function restoreJournal(v: unknown): JournalPage[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isJournalPage).slice(-MAX_JOURNAL_PAGES).map(cloneJournalPage);
}

/** The persisted shape, field by field: acceptance, domain restore, and persist. */
export const VOYAGE_SAVE_FIELDS = {
  jumpCount: {
    validate: (v) => inRange(v, 1, MAX_PERSISTED_RESOURCE),
    restore: (v, { current }) =>
      clampNum(Math.floor(finiteNum(v, current.jumpCount)), 1, MAX_PERSISTED_RESOURCE),
    pick: (state) => state.jumpCount,
  },
  sectorBag: {
    validate: (v) => isStringArray(v, MAX_ARRAY_LEN),
    restore: (v, { current, hasNode }) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === "string" && hasNode(x))
        : current.sectorBag,
    pick: (_state, source) => source.sectorBag,
  },
  mission: {
    validate: (v) => v === undefined || v === null || isMissionRoute(v),
    restore: (v, { current, hasNode }) => {
      if (!isRecord(v)) return current.mission;
      const rawSteps = Array.isArray(v["steps"]) ? v["steps"] : [];
      const steps = rawSteps.filter(
        (step): step is string => typeof step === "string" && hasNode(step),
      );
      // A route with any unresolvable step (plugin unloaded) is dropped, not
      // truncated: truncating would let the clamped index pay for a step
      // that was never walked.
      if (steps.length === 0 || steps.length !== rawSteps.length) return null;
      return {
        id: String(v["id"]),
        label: String(v["label"]),
        steps,
        index: clampNum(Math.floor(finiteNum(v["index"], 0)), 0, steps.length),
        rewardFlux: clampNum(finiteNum(v["rewardFlux"], 0), 0, 1_000_000),
        rewardRep: clampNum(finiteNum(v["rewardRep"], 0), 0, 1_000_000),
      };
    },
    pick: (state) => (state.mission ? structuredClone(state.mission) : null),
  },
  completedMissions: {
    validate: (v) => v === undefined || isStringArray(v, MAX_ARRAY_LEN),
    restore: (v, { current }) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === "string")
        : [...current.completedMissions],
    pick: (state) => [...state.completedMissions],
  },
  hull: {
    validate: (v) => inRange(v, 0, 10_000),
    restore: (v, { current, config }) => clampNum(finiteNum(v, current.hull), 0, config.MAX_HULL),
    pick: (state) => state.hull,
  },
  fuel: {
    validate: (v) => inRange(v, 0, MAX_PERSISTED_RESOURCE),
    restore: (v, { current }) => clampNum(finiteNum(v, current.fuel), 0, MAX_PERSISTED_RESOURCE),
    pick: (state) => state.fuel,
  },
  flux: {
    validate: (v) => inRange(v, 0, MAX_PERSISTED_RESOURCE),
    restore: (v, { current }) => clampNum(finiteNum(v, current.flux), 0, MAX_PERSISTED_RESOURCE),
    pick: (state) => state.flux,
  },
  rep: {
    validate: (v) => inRange(v, 0, MAX_PERSISTED_RESOURCE),
    restore: (v, { current }) => clampNum(finiteNum(v, current.rep), 0, MAX_PERSISTED_RESOURCE),
    pick: (state) => state.rep,
  },
  energy: {
    validate: (v) => inRange(v, 0, 10_000),
    restore: (v, { current }) => clampNum(finiteNum(v, current.energy), 0, Number.MAX_SAFE_INTEGER),
    pick: (state) => state.energy,
  },
  engineTier: {
    validate: (v) => inRange(v, 0, 100),
    restore: (v, { current, config }) =>
      clampNum(Math.floor(finiteNum(v, current.engineTier)), 0, config.MAX_TIER),
    pick: (state) => state.engineTier,
  },
  weaponTier: {
    validate: (v) => inRange(v, 0, 100),
    restore: (v, { current, config }) =>
      clampNum(Math.floor(finiteNum(v, current.weaponTier)), 0, config.MAX_TIER),
    pick: (state) => state.weaponTier,
  },
  // Required: pre-outfit archives omit these and must fail validation.
  modules: {
    validate: (v) => isStringArray(v, MAX_ARRAY_LEN),
    restore: (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []),
    pick: (state) => [...state.modules],
  },
  carriages: {
    validate: (v) => isStringArray(v, MAX_ARRAY_LEN),
    restore: (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []),
    pick: (state) => [...state.carriages],
  },
  dimId: {
    validate: () => true,
    restore: (v, { current }) => (typeof v === "string" && v ? v : current.dimId),
    pick: (state) => state.dimId,
  },
  dimName: {
    validate: () => true,
    restore: (v, { current }) => (typeof v === "string" && v ? v : current.dimName),
    pick: (state) => state.dimName,
  },
  isSurveyed: {
    validate: () => true,
    restore: (v) => !!v,
    pick: (state) => !!state.isSurveyed,
  },
  seenCutscenes: {
    validate: (v) => isStringArray(v, MAX_ARRAY_LEN),
    restore: (v, { current }) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === "string")
        : current.seenCutscenes,
    pick: (state) => state.seenCutscenes ?? [],
  },
  storyProgress: {
    validate: (v) => v === undefined || isStoryProgress(v),
    restore: (v) => (isStoryProgress(v) ? structuredClone(v) : {}),
    pick: (state) => structuredClone(state.storyProgress ?? {}),
  },
  pluginState: {
    validate: (v) =>
      isRecord(v) &&
      Object.keys(v).length <= MAX_PLUGIN_STATE_KEYS &&
      jsonBytes(v) <= MAX_PLUGIN_FIELD_BYTES,
    restore: (v) => (isRecord(v) ? { ...v } : {}),
    pick: (state) => ({ ...state.pluginState }),
  },
  difficulty: {
    validate: (v) => v === undefined || isDifficultyId(v),
    restore: (v) => (isDifficultyId(v) ? v : DEFAULT_DIFFICULTY_ID),
    pick: (state) => state.difficulty ?? DEFAULT_DIFFICULTY_ID,
  },
  // Optional markers: old saves restore to false, and a hand-edited value must
  // not invalidate the archive (fallback semantics, like isSurveyed).
  tutorialInProgress: {
    validate: () => true,
    restore: (v) => v === true,
    pick: (state) => state.tutorialInProgress === true,
  },
  legOpen: {
    validate: () => true,
    restore: (v) => v === true,
    pick: (state) => state.legOpen === true,
  },
  // Optional journal: missing restores to []. Malformed entries are dropped
  // on restore; the pick pass never aliases live pages.
  journal: {
    validate: (v) =>
      v === undefined ||
      (Array.isArray(v) && v.length <= MAX_JOURNAL_PAGES && v.every(isJournalPage)),
    restore: (v) => restoreJournal(v),
    pick: (state) => (state.journal ?? []).map(cloneJournalPage),
  },
} satisfies VoyageFieldCodecs;

const VOYAGE_FIELDS = Object.keys(VOYAGE_SAVE_FIELDS) as VoyageField[];

function readField(
  key: VoyageField,
  raw: Record<string, unknown>,
  ctx: VoyageSaveContext,
): unknown {
  return VOYAGE_SAVE_FIELDS[key].restore(raw[key], ctx);
}

function pickField(key: VoyageField, state: SaveState, source: VoyageSaveSource): unknown {
  return VOYAGE_SAVE_FIELDS[key].pick(state, source);
}

function collect(read: (key: VoyageField) => unknown): VoyageValues {
  return Object.fromEntries(VOYAGE_FIELDS.map((key) => [key, read(key)])) as VoyageValues;
}

/** Shape check for an untrusted payload; domain fallbacks happen in restore. */
export function validateVoyageSave(value: Record<string, unknown>): boolean {
  return VOYAGE_FIELDS.every((key) => VOYAGE_SAVE_FIELDS[key].validate(value[key]));
}

/** Sanitize a saved payload against the live state, config and registry. */
export function restoreVoyageSave(
  saved: SerializedVoyage,
  ctx: VoyageSaveContext,
): SerializedVoyage {
  // A corrupt archive can be any JSON value, including null or a primitive.
  const raw: Record<string, unknown> = isRecord(saved) ? saved : {};
  return collect((key) => readField(key, raw, ctx));
}

/** Persist the live state; the conduit supplies the sector bag. */
export function serializeVoyage(state: SaveState, source: VoyageSaveSource): SerializedVoyage {
  return collect((key) => pickField(key, state, source));
}
