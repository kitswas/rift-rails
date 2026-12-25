// Realm Request deck: pure draw/judge/close rules for one non-Hub Realm and
// its Hub-to-Hub Chapter. Stores plain tag keys and counters only - never
// prose, functions or template objects. Template lookup happens at render
// time by stored key, so judge() is random-free and template-free.
//
// Post-Survey affordability is not re-derived here: the caller (Voyage)
// precomputes the affordable, requirement-met, non-menu actions with
// resolveActionQuote on a post-Survey clone and passes them as viableActions.
// This module picks among what it is handed, guaranteeing the drawn target is
// in that viable set whenever the set is non-empty. When viableActions is
// explicitly provided and empty, arrive returns null (no disabled Brief).
import type { ActionId, DifficultyId, NodeId, SaveState } from "./types";
import { MAX_CHAPTER_STEPS, MAX_REQUEST_ID_CHARS, MAX_REQUEST_TAG_CHARS } from "./policy";

export type RequestStatus = "open" | "resolved";

export interface RealmRequest {
  nodeId: NodeId;
  problemTag: string;
  constraintTag: string;
  /** Trait key the matching action must carry; also the clue key. */
  trait: string;
  targetActionId: ActionId;
  /** True when only one action was viable, so the request names no false choice. */
  direct: boolean;
  status: RequestStatus;
  /** 1-based step of this request inside its Chapter. */
  step: number;
  actorKey: string | null;
  targetKey: string | null;
  templateKey: string | null;
}

export interface ChapterState {
  problemTag: string;
  /** Requests drawn so far in this leg. */
  step: number;
  resolved: number;
  lastActorKey: string | null;
  lastTargetKey: string | null;
}

export interface ChapterSummary {
  problemTag: string;
  stepsTotal: number;
  stepsResolved: number;
  lastNodeId: NodeId | null;
  lastTrait: string | null;
}

/** One closed chapter as an immutable scrapbook page in the Voyage Journal. */
export interface JournalPage {
  chapter: number;
  waypoint: number;
  realm: string;
  difficulty: DifficultyId;
  problemTag: string;
  stepsTotal: number;
  stepsResolved: number;
  lastTrait: string | null;
  resolved: boolean;
}

/** Data-only narrative attachment keyed by trait/problem tags; no prose here. */
export interface NarrativeTemplate {
  key: string;
  problemTag?: string;
  trait?: string;
  actorKey?: string | null;
  targetKey?: string | null;
}

export type Fit = { kind: "match" } | { kind: "mismatch"; trait: string } | { kind: "unfit" };

/**
 * Mechanical trait per base action. One trait per action keeps the clue, the
 * quote annotation and the settlement log reading the same table. Unknown or
 * plugin actions have no trait and only match when named as targetActionId.
 */
const ACTION_TRAITS: ReadonlyMap<string, string> = new Map([
  ["res_siphon", "vapor"],
  ["res_harvest", "surface"],
  ["res_drill", "iron"],
  ["maze_blast", "force"],
  ["maze_map_fuel", "core"],
  ["maze_map_flux", "artifact"],
  ["hunt_solitary", "solitude"],
  ["hunt_pack", "pack"],
  ["hunt_deep", "deep"],
]);

const TRAIT_LABELS: ReadonlyMap<string, string> = new Map([
  ["vapor", "vapor"],
  ["surface", "surface"],
  ["iron", "iron"],
  ["force", "force"],
  ["core", "core"],
  ["artifact", "artifact"],
  ["solitude", "solitude"],
  ["pack", "pack"],
  ["deep", "deep"],
]);

/** One visual mark per trait: players match the mark, not a written hint. */
const TRAIT_GLYPHS: ReadonlyMap<string, string> = new Map([
  ["vapor", "≈"],
  ["surface", "▤"],
  ["iron", "▣"],
  ["force", "✸"],
  ["core", "◉"],
  ["artifact", "✦"],
  ["solitude", "⊙"],
  ["pack", "⁂"],
  ["deep", "▼"],
]);

const TRAIT_GLYPH_FALLBACK = "◆";

/** Visual glyph for a trait key; unknown/plugin traits share the fallback mark. */
export function traitGlyph(trait: string): string {
  return TRAIT_GLYPHS.get(trait) ?? TRAIT_GLYPH_FALLBACK;
}

/** True when the trait has its own glyph in the shipped table. */
export function isKnownTrait(trait: string): boolean {
  return TRAIT_GLYPHS.has(trait);
}

const NODE_PROBLEM_TAGS: ReadonlyMap<string, string> = new Map([
  ["hunt", "beasts"],
  ["res", "supply"],
  ["maze", "ruins"],
  ["hub", "hub"],
]);

/** Mechanical trait key a base action carries; undefined for plugin/unknown actions. */
export function actionTrait(actionId: string): string | undefined {
  return ACTION_TRAITS.get(actionId);
}

/** True for a base realm node id (the map keys are the shipped nodes). */
export function isKnownRealmNode(nodeId: string): boolean {
  return NODE_PROBLEM_TAGS.has(nodeId);
}

function boundedTag(value: string | null | undefined, fallback: string): string {
  return typeof value === "string" && value.length > 0
    ? value.slice(0, MAX_REQUEST_TAG_CHARS)
    : fallback;
}

function boundedId(value: string | null | undefined, fallback: string): string {
  return typeof value === "string" && value.length > 0
    ? value.slice(0, MAX_REQUEST_ID_CHARS)
    : fallback;
}

function boundedKey(value: string | null | undefined): string | null {
  return typeof value === "string" && value.length > 0
    ? value.slice(0, MAX_REQUEST_TAG_CHARS)
    : null;
}

function finiteRoll(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function pickIndex(length: number, roll: unknown): number {
  return Math.min(length - 1, Math.max(0, Math.floor(finiteRoll(roll) * length)));
}

function count(value: unknown, fallback = 0): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(MAX_CHAPTER_STEPS, Math.max(0, n));
}

/** Minimal reader-facing label per trait key; unknown keys read as themselves. */
export function traitLabel(trait: string): string {
  return TRAIT_LABELS.get(trait) ?? trait.slice(0, MAX_REQUEST_TAG_CHARS);
}

export interface ArriveInput {
  /** Pre-Survey state at the destination Realm. */
  state: SaveState;
  nodeId: NodeId;
  /** Candidate actions offered by the node. */
  actions: readonly ActionId[];
  /**
   * Post-Survey affordable, requirement-met, non-menu actions from the caller's
   * quote pass. Defaults to every candidate when omitted.
   */
  viableActions?: readonly ActionId[];
  chapter: ChapterState | null;
  templates: readonly NarrativeTemplate[];
  /** Injected randomness; the deck never reads module-global randomness. */
  random: () => number;
  /** Readable label for plugin/unknown actions; base traits come from the table. */
  getActionLabel?: (actionId: ActionId) => string | undefined;
}

export interface ArriveResult {
  request: RealmRequest;
  chapter: ChapterState;
}

function arriveImpl(input: ArriveInput): ArriveResult | null {
  const { nodeId, actions, chapter, templates, random } = input;
  const candidates = actions.filter((id) => typeof id === "string" && id.length > 0);
  const viable =
    input.viableActions !== undefined
      ? input.viableActions.filter((id) => candidates.includes(id))
      : candidates;

  // A request never names a disabled action. When the caller supplied a
  // post-Survey viable set and nothing in it is affordable (cornered arrival,
  // or no candidates), there is no Request; the jump remains allowed.
  if (input.viableActions !== undefined && viable.length === 0) return null;

  // viableActions omitted: default to every candidate (legacy/unspecified).
  const pool = viable;
  const direct = pool.length <= 1;

  let targetActionId = pool[0] ?? boundedId(nodeId, "none");
  if (!direct) {
    targetActionId = pool[pickIndex(pool.length, random?.())] ?? targetActionId;
  }

  const trait = boundedTag(
    ACTION_TRAITS.get(targetActionId) ?? input.getActionLabel?.(targetActionId),
    boundedTag(targetActionId, "none"),
  );
  const problemTag = boundedTag(
    chapter?.problemTag,
    boundedTag(NODE_PROBLEM_TAGS.get(nodeId), boundedTag(nodeId, "none")),
  );

  const applicable = templates.filter(
    (template) =>
      (template.trait === undefined || template.trait === trait) &&
      (template.problemTag === undefined || template.problemTag === problemTag),
  );
  const template =
    applicable.length === 0
      ? undefined
      : applicable.length === 1
        ? applicable[0]
        : applicable[pickIndex(applicable.length, random?.())];

  // X-verb-Y chain rotation: the new actor reuses the prior target when there
  // is one, otherwise the prior actor. A plugin template may override the key.
  const actorKey =
    boundedKey(template?.actorKey) ??
    boundedKey(chapter?.lastTargetKey) ??
    boundedKey(chapter?.lastActorKey);
  const targetKey = boundedKey(template?.targetKey);
  const step = Math.min(MAX_CHAPTER_STEPS, count(chapter?.step) + 1);

  const request: RealmRequest = {
    nodeId: boundedId(nodeId, "none"),
    problemTag,
    constraintTag: trait,
    trait,
    targetActionId: boundedId(targetActionId, ""),
    direct,
    status: "open",
    step,
    actorKey,
    targetKey,
    templateKey: boundedKey(template?.key),
  };
  const nextChapter: ChapterState = {
    problemTag,
    step,
    resolved: count(chapter?.resolved),
    lastActorKey: actorKey,
    lastTargetKey: targetKey,
  };
  return { request, chapter: nextChapter };
}

/** Judge one action by pure stored keys: no randomness, no template lookup. */
function judgeFit(request: RealmRequest | null | undefined, actionId: ActionId): Fit {
  if (!request || request.status !== "open") return { kind: "unfit" };
  const trait = ACTION_TRAITS.get(actionId);
  if (actionId === request.targetActionId || (trait !== undefined && trait === request.trait)) {
    return { kind: "match" };
  }
  if (trait !== undefined) return { kind: "mismatch", trait: request.trait };
  return { kind: "unfit" };
}

function closeChapterImpl(
  chapter: ChapterState | null | undefined,
  request: RealmRequest | null | undefined,
): ChapterSummary {
  const lastNodeId = boundedTag(request?.nodeId, "");
  const lastTrait = boundedTag(request?.trait, "");
  // The current request is included in stepsTotal; only the chapter's resolved
  // counter counts as resolved, so an open request at close stays an unresolved
  // step (and a corrupt over-count can never exceed stepsTotal).
  const stepsTotal = Math.max(count(chapter?.step), request ? count(request.step) : 0);
  return {
    problemTag: boundedTag(chapter?.problemTag ?? request?.problemTag, "none"),
    stepsTotal,
    stepsResolved: Math.min(stepsTotal, count(chapter?.resolved)),
    lastNodeId: lastNodeId || null,
    lastTrait: lastTrait || null,
  };
}

/**
 * Revalidate an open request against a fresh viable action set (same bound as
 * arrive) without advancing the chapter step: keep the target when it is still
 * viable, swap to the first viable action otherwise, or return null when none
 * remain so the Brief clears.
 */
function retargetImpl(
  request: RealmRequest,
  viableActions: readonly ActionId[],
  getActionLabel?: (actionId: ActionId) => string | undefined,
): RealmRequest | null {
  const viable = viableActions.filter((id) => typeof id === "string" && id.length > 0);
  if (viable.length === 0) return null;
  const direct = viable.length <= 1;
  if (viable.includes(request.targetActionId)) {
    return direct === request.direct ? request : { ...request, direct };
  }
  const targetActionId = viable[0]!;
  const trait = boundedTag(
    ACTION_TRAITS.get(targetActionId) ?? getActionLabel?.(targetActionId),
    boundedId(targetActionId, "none"),
  );
  return {
    ...request,
    targetActionId: boundedId(targetActionId, ""),
    trait,
    constraintTag: trait,
    direct,
  };
}

export interface RequestDeck {
  arrive(input: ArriveInput): ArriveResult | null;
  judge(request: RealmRequest | null | undefined, actionId: ActionId): Fit;
  closeChapter(
    chapter: ChapterState | null | undefined,
    request: RealmRequest | null | undefined,
  ): ChapterSummary;
  retarget(
    request: RealmRequest,
    viableActions: readonly ActionId[],
    getActionLabel?: (actionId: ActionId) => string | undefined,
  ): RealmRequest | null;
}

export const RequestDeck: RequestDeck = {
  arrive: arriveImpl,
  judge: judgeFit,
  closeChapter: closeChapterImpl,
  retarget: retargetImpl,
};
