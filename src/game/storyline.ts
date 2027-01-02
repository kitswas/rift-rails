import { pluginKey } from "./pluginKey";
import { MAX_CHOICES, MAX_NODES, MAX_STORIES, MAX_STORY_BYTES } from "./policy";
import type { StoryTraceEntry, TextStrings } from "./types";
import type { Voyage } from "./voyage";
import { isRecord } from "./guards";

export const STORY_EVENTS = [
  "afterAction",
  "afterJump",
  "afterMission",
  "afterMissionComplete",
  "onEnter",
] as const;

export type StoryEvent = (typeof STORY_EVENTS)[number];

export type StoryTrigger =
  | { event: "afterAction"; actionId: string; success?: boolean }
  | { event: "afterJump"; jumpCount?: number }
  | { event: "afterMission"; missionId: string }
  | { event: "afterMissionComplete"; missionId: string }
  | { event: "onEnter"; phase: string };

export interface StoryChoice {
  id: string;
  label: string;
  next: string | null;
}

export interface StoryNode {
  id: string;
  actor: string;
  verb: string;
  target: string;
  outcome: string;
  text: string;
  trigger?: StoryTrigger;
  choices: StoryChoice[];
}

export interface StorylineDefinition {
  id: string;
  title: string;
  description: string;
  start: StoryTrigger;
  first: string;
  nodes: StoryNode[];
}

export interface StoryScene {
  pluginId: string;
  storyId: string;
  title: string;
  node: StoryNode;
}

export interface StoryJournalEntry {
  pluginId: string;
  storyId: string;
  title: string;
  description: string;
  status: "waiting" | "active" | "complete" | "abandoned";
  step: string | null;
  /** The raw event still awaited by an active, waiting branch. */
  pendingTrigger: StoryTrigger | null;
  trace: StoryTraceEntry[];
}

export interface StorylineHooks {
  show: (scene: StoryScene, choose: (choiceIndex: number) => void) => void;
  changed?: () => void;
  save?: () => void;
}

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
const STORY_EVENT_SET: ReadonlySet<string> = new Set(STORY_EVENTS);
const STORY_DIALOGUE_PHASES = new Set(["START", "IDLE", "ENCOUNTER"]);

function isStoryEvent(value: unknown): value is StoryEvent {
  return typeof value === "string" && STORY_EVENT_SET.has(value);
}

/** A plugin id string that satisfies ID_RE; null for anything else (numbers included). */
function idOf(value: unknown): string | null {
  return typeof value === "string" && ID_RE.test(value) ? value : null;
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function parseTrigger(value: unknown): StoryTrigger | null {
  if (!isRecord(value) || !isStoryEvent(value.event)) return null;
  const event = value.event;
  if (event === "afterAction") {
    if (!boundedText(value.actionId, 128)) return null;
    if (value.success !== undefined && typeof value.success !== "boolean") return null;
    return {
      event,
      actionId: value.actionId,
      ...(value.success === undefined ? {} : { success: value.success }),
    };
  }
  if (event === "afterJump") {
    if (value.jumpCount === undefined) return { event };
    if (
      typeof value.jumpCount !== "number" ||
      !Number.isInteger(value.jumpCount) ||
      value.jumpCount < 1
    ) {
      return null;
    }
    return { event, jumpCount: value.jumpCount };
  }
  if (event === "afterMission" || event === "afterMissionComplete") {
    if (!boundedText(value.missionId, 128)) return null;
    return { event, missionId: value.missionId };
  }
  if (!boundedText(value.phase, 64) || !STORY_DIALOGUE_PHASES.has(value.phase)) return null;
  return { event, phase: value.phase };
}

function parseNode(value: unknown): StoryNode | null {
  if (!isRecord(value)) return null;
  const id = idOf(value.id);
  if (
    !id ||
    !boundedText(value.actor, 80) ||
    !boundedText(value.verb, 80) ||
    !boundedText(value.target, 120) ||
    !boundedText(value.outcome, 240) ||
    !boundedText(value.text, 2000)
  )
    return null;
  const trigger = value.trigger === undefined ? undefined : parseTrigger(value.trigger);
  if (value.trigger !== undefined && trigger === null) return null;
  if (
    !Array.isArray(value.choices) ||
    value.choices.length < 1 ||
    value.choices.length > MAX_CHOICES
  )
    return null;
  const choices: StoryChoice[] = [];
  const ids = new Set<string>();
  for (const choice of value.choices) {
    if (!isRecord(choice) || !boundedText(choice.label, 240)) return null;
    const choiceId = idOf(choice.id);
    const next = choice.next === null ? null : idOf(choice.next);
    if (!choiceId || ids.has(choiceId) || (choice.next !== null && !next)) return null;
    ids.add(choiceId);
    choices.push({ id: choiceId, label: choice.label, next });
  }
  return {
    id,
    actor: value.actor,
    verb: value.verb,
    target: value.target,
    outcome: value.outcome,
    text: value.text,
    ...(trigger ? { trigger } : {}),
    choices,
  };
}

export function validateStoryline(value: unknown): StorylineDefinition | null {
  try {
    if (!isRecord(value) || JSON.stringify(value).length > MAX_STORY_BYTES) return null;
  } catch {
    return null;
  }
  const id = idOf(value.id);
  const first = idOf(value.first);
  if (!id || !first || !boundedText(value.title, 120) || !boundedText(value.description, 500))
    return null;
  const start = parseTrigger(value.start);
  if (
    !start ||
    !Array.isArray(value.nodes) ||
    value.nodes.length < 1 ||
    value.nodes.length > MAX_NODES
  )
    return null;
  const nodes: StoryNode[] = [];
  const byId = new Map<string, StoryNode>();
  for (const raw of value.nodes) {
    const node = parseNode(raw);
    if (!node || byId.has(node.id)) return null;
    nodes.push(node);
    byId.set(node.id, node);
  }
  if (!byId.has(first) || byId.get(first)?.trigger) return null;
  for (const node of nodes) {
    for (const choice of node.choices) if (choice.next && !byId.has(choice.next)) return null;
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return false;
    if (visited.has(id)) return true;
    const node = byId.get(id);
    if (!node) return false;
    visiting.add(id);
    for (const choice of node.choices) if (choice.next && !visit(choice.next)) return false;
    visiting.delete(id);
    visited.add(id);
    return true;
  };
  if (!visit(first) || visited.size !== nodes.length) return null;
  return {
    id,
    title: value.title,
    description: value.description,
    start,
    first,
    nodes,
  };
}

function isStopScopedTrigger(trigger: StoryTrigger | undefined): boolean {
  return trigger?.event === "afterAction" || trigger?.event === "afterMission";
}

function matches(trigger: StoryTrigger, event: StoryEvent, payload: unknown): boolean {
  if (trigger.event !== event || !isRecord(payload)) return false;
  if (trigger.event === "afterAction") {
    return (
      trigger.actionId === payload.actionId &&
      (trigger.success === undefined || trigger.success === payload.success)
    );
  }
  if (trigger.event === "afterJump") {
    return trigger.jumpCount === undefined || trigger.jumpCount === payload.jumpCount;
  }
  if (trigger.event === "afterMission" || trigger.event === "afterMissionComplete") {
    return trigger.missionId === payload.missionId;
  }
  return trigger.phase === payload.phase;
}

export class StorylineService {
  private readonly voyage: Voyage;
  private readonly hooks: StorylineHooks;
  private readonly text: TextStrings;
  private readonly stories = new Map<
    string,
    { pluginId: string; definition: StorylineDefinition }
  >();
  private readonly presented = new Set<string>();
  private started = false;

  constructor(voyage: Voyage, hooks: StorylineHooks, text: TextStrings) {
    this.voyage = voyage;
    this.hooks = hooks;
    this.text = text;
  }

  register(pluginId: string, raw: unknown): void {
    const definition = validateStoryline(raw);
    if (!definition) throw new Error("invalid storyline definition");
    const key = this.key(pluginId, definition.id);
    if (this.stories.has(key)) throw new Error(`duplicate storyline: ${definition.id}`);
    if (this.stories.size >= MAX_STORIES) throw new Error("storyline limit reached");
    // Cap counts live progress only: completed keys from unregistered plugins are
    // retained (they may re-enable) but must not block new stories.
    const liveProgress = Object.entries(this.voyage.state.storyProgress).filter(
      ([k, p]) => this.stories.has(k) || p?.status !== "complete",
    ).length;
    if (!this.voyage.state.storyProgress[key] && liveProgress >= MAX_STORIES) {
      throw new Error("saved storyline limit reached");
    }
    this.stories.set(key, { pluginId, definition });
    this.hooks.changed?.();
    if (this.started) this.resume(key);
  }

  removePlugin(pluginId: string): void {
    for (const [key, story] of this.stories) {
      if (story.pluginId !== pluginId) continue;
      this.stories.delete(key);
      this.presented.delete(key);
    }
    this.hooks.changed?.();
  }

  start(): void {
    this.started = true;
    for (const key of this.stories.keys()) this.resume(key);
    this.hooks.changed?.();
  }

  handleEvent(event: StoryEvent, payload: unknown): void {
    if (!this.started) return;
    if (this.voyage.state.phase === "DEAD" || this.voyage.state.phase === "STRANDED") return;
    for (const [key, { pluginId, definition }] of this.stories) {
      const progress = this.voyage.state.storyProgress[key];
      if (!progress) {
        if (!matches(definition.start, event, payload)) continue;
        this.voyage.state.storyProgress[key] = {
          status: "active",
          nodeId: definition.first,
          waiting: false,
          trace: [],
        };
        this.changed();
        this.present(key, pluginId, definition);
        continue;
      }
      if (progress.status !== "active" || !progress.waiting) continue;
      const node = definition.nodes.find((item) => item.id === progress.nodeId);
      if (!node?.trigger || !matches(node.trigger, event, payload)) continue;
      progress.waiting = false;
      this.changed();
      this.present(key, pluginId, definition);
    }
    if (event === "afterJump") {
      let abandoned = false;
      for (const [key, { definition }] of this.stories) {
        const progress = this.voyage.state.storyProgress[key];
        if (progress?.status !== "active" || !progress.waiting) continue;
        const node = definition.nodes.find((item) => item.id === progress.nodeId);
        if (!isStopScopedTrigger(node?.trigger)) continue;
        progress.status = "abandoned";
        progress.waiting = false;
        abandoned = true;
      }
      if (abandoned) this.changed();
    }
    for (const key of this.stories.keys()) this.resume(key);
  }

  choose(pluginId: string, storyId: string, choiceIndex: number): void {
    const key = this.key(pluginId, storyId);
    const story = this.stories.get(key);
    const progress = this.voyage.state.storyProgress[key];
    const node = story?.definition.nodes.find((item) => item.id === progress?.nodeId);
    const choice = node?.choices[choiceIndex];
    if (!story || !progress || progress.status !== "active" || progress.waiting || !node || !choice)
      return;
    this.presented.delete(key);
    progress.trace.push({ nodeId: node.id, choiceId: choice.id });
    if (!choice.next) {
      progress.status = "complete";
      this.changed();
      return;
    }
    progress.nodeId = choice.next;
    const next = story.definition.nodes.find((item) => item.id === choice.next);
    progress.waiting = !!next?.trigger;
    this.changed();
    if (!progress.waiting) this.present(key, pluginId, story.definition);
  }

  journal(): StoryJournalEntry[] {
    return [...this.stories.entries()].map(([key, { pluginId, definition }]) => {
      const progress = this.voyage.state.storyProgress[key];
      const node =
        progress?.status === "active"
          ? definition.nodes.find((item) => item.id === progress.nodeId)
          : undefined;
      const trace: StoryTraceEntry[] = (progress?.trace ?? []).map((step) => {
        const traceNode = definition.nodes.find((item) => item.id === step.nodeId);
        const traceChoice = traceNode?.choices.find((item) => item.id === step.choiceId);
        return {
          nodeId: step.nodeId,
          choiceId: step.choiceId,
          actor: traceNode?.actor ?? "Unknown actor",
          verb: traceNode?.verb ?? "selected",
          target: traceNode?.target ?? step.nodeId,
          outcome: traceNode?.outcome ?? "This step is no longer available",
          choiceLabel: traceChoice?.label ?? step.choiceId,
        };
      });
      return {
        pluginId,
        storyId: definition.id,
        title: definition.title,
        description: definition.description,
        status:
          progress?.status === "complete"
            ? "complete"
            : progress?.status === "abandoned"
              ? "abandoned"
              : progress
                ? "active"
                : "waiting",
        step: node
          ? this.text.formatChainLine(node.actor, node.verb, node.target, node.outcome)
          : null,
        pendingTrigger: progress?.status === "active" ? (node?.trigger ?? null) : null,
        trace,
      };
    });
  }

  marksActionScene(actionId: string, odds: number | null): boolean {
    if (!this.started) return false;
    for (const trigger of this.pendingTriggers()) {
      if (trigger.event !== "afterAction" || trigger.actionId !== actionId) continue;
      if (trigger.success === undefined) return true;
      if (trigger.success === true && (odds === null || odds >= 1)) return true;
      if (trigger.success === false && odds !== null && odds <= 0) return true;
    }
    return false;
  }

  marksMissionScene(missionId: string): boolean {
    if (!this.started) return false;
    return this.pendingTriggers().some(
      (trigger) => trigger.event === "afterMission" && trigger.missionId === missionId,
    );
  }

  private pendingTriggers(): StoryTrigger[] {
    const triggers: StoryTrigger[] = [];
    for (const [key, { definition }] of this.stories) {
      const progress = this.voyage.state.storyProgress[key];
      if (!progress) {
        triggers.push(definition.start);
        continue;
      }
      if (progress.status !== "active" || !progress.waiting) continue;
      const node = definition.nodes.find((item) => item.id === progress.nodeId);
      if (node?.trigger) triggers.push(node.trigger);
    }
    return triggers;
  }

  private key(pluginId: string, storyId: string): string {
    return pluginKey(pluginId, storyId);
  }

  private changed(): void {
    this.hooks.changed?.();
    this.hooks.save?.();
  }

  private resume(key: string): void {
    const story = this.stories.get(key);
    const progress = this.voyage.state.storyProgress[key];
    if (story && progress?.status === "active" && !progress.waiting) {
      this.present(key, story.pluginId, story.definition);
    }
  }

  private present(key: string, pluginId: string, definition: StorylineDefinition): void {
    const progress = this.voyage.state.storyProgress[key];
    const node = definition.nodes.find((item) => item.id === progress?.nodeId);
    if (!progress || progress.status !== "active" || progress.waiting || !node) return;
    if (this.presented.has(key) || !STORY_DIALOGUE_PHASES.has(this.voyage.state.phase)) return;
    this.presented.add(key);
    this.hooks.show(
      { pluginId, storyId: definition.id, title: definition.title, node },
      (choiceIndex) => this.choose(pluginId, definition.id, choiceIndex),
    );
  }
}
