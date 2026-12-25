// One codec for the persisted voyage shape. The field table is checked to
// cover every SerializedVoyage key, so adding a field is a single edit here.
import type { GameConfig, SaveState, SerializedVoyage, StoryProgress } from "./types";
import { DEFAULT_DIFFICULTY_ID, isDifficultyId } from "./types";
import { MAX_PERSISTED_RESOURCE } from "./resources";
import { clampNum, finiteNum, isFiniteNum, isRecord, isStringArray } from "./guards";
import {
  MAX_ARRAY_LEN,
  MAX_CHAPTER_STEPS,
  MAX_JOURNAL_PAGES,
  MAX_PLUGIN_FIELD_BYTES,
  MAX_PLUGIN_STATE_KEYS,
  MAX_REQUEST_ID_CHARS,
  MAX_REQUEST_TAG_CHARS,
  MAX_STORY_KEYS,
  MAX_STORY_TRACE,
} from "./policy";
import type { ChapterState, JournalPage, RealmRequest } from "./requests";
import { actionTrait, isKnownRealmNode } from "./requests";
import { parsePluginKey } from "./pluginKey";

export interface VoyageSaveContext {
  /** Live state, used as the fallback for each malformed field. */
  current: SaveState;
  config: GameConfig;
  hasNode(id: string): boolean;
  /** Known action lookup; every restored request must name one. */
  hasAction(id: string): boolean;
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
    if (progress["status"] !== "active" && progress["status"] !== "complete") return false;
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

function isTag(v: unknown): v is string {
  return typeof v === "string" && v.length <= MAX_REQUEST_TAG_CHARS;
}

function isNonEmptyTag(v: unknown): v is string {
  return isTag(v) && v.length > 0;
}

function isNonEmptyId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= MAX_REQUEST_ID_CHARS;
}

function isNullableKey(v: unknown): boolean {
  return v === null || isNonEmptyTag(v);
}

function inStepRange(v: unknown): v is number {
  return isFiniteNum(v) && v >= 0 && v <= MAX_CHAPTER_STEPS;
}

function isKnownRequestNode(id: string): boolean {
  return isKnownRealmNode(id) || parsePluginKey(id) !== null;
}

function isKnownActionOrPlugin(id: string): boolean {
  return actionTrait(id) !== undefined || parsePluginKey(id) !== null;
}

function isRealmRequest(v: unknown): v is RealmRequest {
  if (!isRecord(v)) return false;
  if (!isNonEmptyId(v["nodeId"]) || !isKnownRequestNode(v["nodeId"])) return false;
  if (!isNonEmptyTag(v["problemTag"]) || !isNonEmptyTag(v["constraintTag"])) return false;
  if (!isNonEmptyTag(v["trait"]) || !isNonEmptyId(v["targetActionId"])) return false;
  if (!isKnownActionOrPlugin(v["targetActionId"])) return false;
  // Base actions keep a fixed mechanical trait. Plugin/unknown actions carry a
  // readable label (or the action id), bounded but not constrained to the id.
  const baseTrait = actionTrait(v["targetActionId"]);
  if (baseTrait !== undefined) {
    if (v["trait"] !== baseTrait) return false;
  } else if (!isNonEmptyTag(v["trait"])) {
    return false;
  }
  if (typeof v["direct"] !== "boolean") return false;
  if (v["status"] !== "open" && v["status"] !== "resolved") return false;
  if (!inStepRange(v["step"])) return false;
  if (!isNullableKey(v["actorKey"]) || !isNullableKey(v["targetKey"])) return false;
  if (!isNullableKey(v["templateKey"])) return false;
  return true;
}

function restoreRealmRequest(v: unknown, ctx: VoyageSaveContext): RealmRequest | null {
  if (!isRealmRequest(v)) return null;
  if (!ctx.hasNode(v.nodeId)) return null;
  if (!ctx.hasAction(v.targetActionId)) return null;
  return {
    nodeId: v.nodeId,
    problemTag: v.problemTag,
    constraintTag: v.constraintTag,
    trait: v.trait,
    targetActionId: v.targetActionId,
    direct: v.direct,
    status: v.status,
    step: clampNum(Math.floor(v.step), 0, MAX_CHAPTER_STEPS),
    actorKey: v.actorKey,
    targetKey: v.targetKey,
    templateKey: v.templateKey,
  };
}

function isChapterState(v: unknown): v is ChapterState {
  if (!isRecord(v)) return false;
  if (!isNonEmptyTag(v["problemTag"])) return false;
  if (!inStepRange(v["step"]) || !inStepRange(v["resolved"])) return false;
  if (v["resolved"] > v["step"]) return false;
  if (!isNullableKey(v["lastActorKey"]) || !isNullableKey(v["lastTargetKey"])) return false;
  return true;
}

function isJournalPage(v: unknown): v is JournalPage {
  if (!isRecord(v)) return false;
  if (!isFiniteNum(v["chapter"]) || !Number.isInteger(v["chapter"]) || v["chapter"] < 0) {
    return false;
  }
  if (!isFiniteNum(v["waypoint"]) || !Number.isInteger(v["waypoint"]) || v["waypoint"] < 0) {
    return false;
  }
  if (typeof v["realm"] !== "string" || v["realm"].length > MAX_REQUEST_TAG_CHARS) return false;
  if (!isDifficultyId(v["difficulty"])) return false;
  if (typeof v["problemTag"] !== "string" || v["problemTag"].length > MAX_REQUEST_TAG_CHARS) {
    return false;
  }
  if (!isNonNegativeStep(v["stepsTotal"]) || !isNonNegativeStep(v["stepsResolved"])) return false;
  if (v["stepsResolved"] > v["stepsTotal"]) return false;
  if (
    v["lastTrait"] !== null &&
    (typeof v["lastTrait"] !== "string" || v["lastTrait"].length > MAX_REQUEST_TAG_CHARS)
  ) {
    return false;
  }
  return typeof v["resolved"] === "boolean";
}

function isNonNegativeStep(v: unknown): v is number {
  return (
    typeof v === "number" &&
    Number.isFinite(v) &&
    Number.isInteger(v) &&
    v >= 0 &&
    v <= MAX_CHAPTER_STEPS
  );
}

function cloneJournalPage(page: JournalPage): JournalPage {
  return {
    chapter: page.chapter,
    waypoint: page.waypoint,
    realm: page.realm,
    difficulty: page.difficulty,
    problemTag: page.problemTag,
    stepsTotal: page.stepsTotal,
    stepsResolved: page.stepsResolved,
    lastTrait: page.lastTrait,
    resolved: page.resolved,
  };
}

/** Drop malformed entries and keep the most recent bounded pages. */
function restoreJournal(v: unknown): JournalPage[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isJournalPage).slice(-MAX_JOURNAL_PAGES).map(cloneJournalPage);
}

function restoreChapterState(v: unknown): ChapterState | null {
  if (!isChapterState(v)) return null;
  return {
    problemTag: v.problemTag,
    step: clampNum(Math.floor(v.step), 0, MAX_CHAPTER_STEPS),
    resolved: clampNum(Math.floor(v.resolved), 0, MAX_CHAPTER_STEPS),
    lastActorKey: v.lastActorKey,
    lastTargetKey: v.lastTargetKey,
  };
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
  modules: {
    validate: (v) => v === undefined || isStringArray(v, MAX_ARRAY_LEN),
    restore: (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []),
    pick: (state) => [...state.modules],
  },
  carriages: {
    validate: (v) => v === undefined || isStringArray(v, MAX_ARRAY_LEN),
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
  // Optional marker: old saves restore to false, and a hand-edited value must
  // not invalidate the archive (fallback semantics, like isSurveyed).
  tutorialInProgress: {
    validate: () => true,
    restore: (v) => v === true,
    pick: (state) => state.tutorialInProgress === true,
  },
  // Optional request/chapter: old archives omit them and restore to null.
  // Malformed values also restore to null rather than falling back to live
  // state, so a corrupt tag can never validate as a playable request.
  realmRequest: {
    validate: (v) => v === undefined || v === null || isRealmRequest(v),
    restore: (v, ctx) => restoreRealmRequest(v, ctx),
    pick: (state) => (state.realmRequest ? structuredClone(state.realmRequest) : null),
  },
  chapter: {
    validate: (v) => v === undefined || v === null || isChapterState(v),
    restore: (v) => restoreChapterState(v),
    pick: (state) => (state.chapter ? structuredClone(state.chapter) : null),
  },
  // Optional journal: old archives omit it and restore to []. Malformed
  // entries are dropped on restore; the pick pass never aliases live pages.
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
