// Pure normalization of plugin-declared definitions. The host validates
// untrusted worker messages with these, and the balance harness uses the same
// functions so a simulated plugin cannot drift from a mounted one.
import { ID_RE } from "./manifest";
import {
  MAX_GRANT_AMOUNT,
  MAX_LABEL_CHARS,
  MAX_LOG_CHARS,
  MAX_REQUIRES,
  MAX_RULES,
} from "./policy";
import { isRecord } from "./guards";
import { devLog } from "./devLog";
import { isNumericResource, type NumericResource } from "./types";
import type { RegisteredAction } from "./workerProtocol";
import type { MissionDefinition, NodeDefinition } from "./types";

export function isValidRegId(id: unknown): id is string {
  return typeof id === "string" && ID_RE.test(id);
}

/** True when value is JSON-cloneable (no functions, symbols, bigint, cycles). */
export function isSerializable(v: unknown, depth = 0): boolean {
  if (depth > 10) return false;
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "undefined") return true;
  if (Array.isArray(v)) return v.every((x) => isSerializable(x, depth + 1));
  if (isRecord(v)) {
    return Object.values(v).every((x) => isSerializable(x, depth + 1));
  }
  return false;
}

interface SerializableRule {
  res: NumericResource;
  amount: number;
}

function parseRuleList(raw: unknown): SerializableRule[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_RULES) return null;
  const out: SerializableRule[] = [];
  let total = 0;
  for (const rule of raw) {
    if (!isRecord(rule)) return null;
    // Whitelist only: reject phase/dimId/engineTier/etc.
    if (!isNumericResource(rule.res)) return null;
    // Amounts must be finite, >= 0, within the per-grant cap.
    if (
      typeof rule.amount !== "number" ||
      !Number.isFinite(rule.amount) ||
      rule.amount < 0 ||
      rule.amount > MAX_GRANT_AMOUNT
    ) {
      return null;
    }
    total += rule.amount;
    if (total > MAX_GRANT_AMOUNT) return null; // total grant cap
    out.push({ res: rule.res, amount: rule.amount });
  }
  return out;
}

function parseRequires(raw: unknown): Record<string, number | string> | null {
  if (raw === undefined) return {};
  if (!isRecord(raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length > MAX_REQUIRES) return null;
  const out: Record<string, number | string> = {};
  for (const key of keys) {
    if (key.length === 0 || key.length > 32) return null;
    // Requires keys must be adjustable resources only (no phase/dimId/etc.).
    if (!isNumericResource(key)) return null;
    const value = raw[key];
    if (typeof value === "number") {
      if (!Number.isFinite(value) || value < 0 || value > MAX_GRANT_AMOUNT) return null;
      out[key] = value;
    } else if (typeof value === "string") {
      if (value.length > 128) return null;
      out[key] = value;
    } else {
      return null;
    }
  }
  return out;
}

/** Validate a serializable GameAction (worker form) or return null to reject. */
export function parseActionDef(def: unknown): RegisteredAction | null {
  if (!isRecord(def)) return null;
  if (!isValidRegId(def.id)) return null;
  if (
    typeof def.label !== "string" ||
    def.label.trim().length === 0 ||
    def.label.length > MAX_LABEL_CHARS
  ) {
    return null;
  }
  const consumes = parseRuleList(def.consumes);
  if (consumes === null) return null;
  let produces: SerializableRule[] = [];
  if (def.produces !== undefined) {
    const parsed = parseRuleList(def.produces);
    if (parsed === null) return null;
    produces = parsed;
  }
  let failConsumes: SerializableRule[] = [];
  if (def.failConsumes !== undefined) {
    const parsed = parseRuleList(def.failConsumes);
    if (parsed === null) return null;
    failConsumes = parsed;
  }
  // Combined consumes + produces total must not exceed the grant cap.
  const combined =
    consumes.reduce((s, r) => s + r.amount, 0) +
    produces.reduce((s, r) => s + r.amount, 0) +
    failConsumes.reduce((s, r) => s + r.amount, 0);
  if (combined > MAX_GRANT_AMOUNT) return null;
  const requires = parseRequires(def.requires);
  if (requires === null) return null;
  for (const field of ["logSuccess", "logFail"] as const) {
    const value = def[field];
    if (value !== undefined && (typeof value !== "string" || value.length > MAX_LOG_CHARS)) {
      return null;
    }
  }
  if (def.isMenu !== undefined && typeof def.isMenu !== "boolean") return null;
  if (def.menuTarget !== undefined && typeof def.menuTarget !== "string") return null;
  if (def.uiClass !== undefined && (typeof def.uiClass !== "string" || def.uiClass.length > 64)) {
    return null;
  }
  // Worker definitions are JSON: a probability can never arrive as a function,
  // so any declared value is a mistake. Reject instead of spreading a number
  // into GameAction.probability, where execution would call it and crash.
  if (def.probability !== undefined) {
    devLog.warn(
      "plugins",
      `action ${String(def.id)}: probability must be a function; action rejected`,
    );
    return null;
  }
  if (!isSerializable(def)) return null;
  const normalized: RegisteredAction = {
    ...structuredClone(def),
    id: def.id,
    label: def.label,
    requires,
    consumes: consumes.map(({ res, amount }) => ({ res, amount: () => amount })),
    produces: produces.map(({ res, amount }) => ({ res, amount: () => amount })),
    failConsumes: failConsumes.map(({ res, amount }) => ({ res, amount: () => amount })),
  };
  return normalized;
}

/** Validate a serializable mission definition, normalize defaults, or return null. */
export function parseMissionDef(def: unknown): MissionDefinition | null {
  if (!isRecord(def)) return null;
  if (!isValidRegId(def.id)) return null;
  if (
    typeof def.label !== "string" ||
    def.label.trim().length === 0 ||
    def.label.length > MAX_LABEL_CHARS
  ) {
    return null;
  }
  if (def.desc !== undefined && (typeof def.desc !== "string" || def.desc.length > 2048)) {
    return null;
  }
  if (
    def.repReq !== undefined &&
    (typeof def.repReq !== "number" || !Number.isFinite(def.repReq) || def.repReq < 0)
  ) {
    return null;
  }
  if (
    def.costFuel !== undefined &&
    (typeof def.costFuel !== "number" || !Number.isFinite(def.costFuel) || def.costFuel < 0)
  ) {
    return null;
  }
  if (def.once !== undefined && typeof def.once !== "boolean") return null;
  if (!Array.isArray(def.steps) || def.steps.length === 0 || def.steps.length > 100) return null;
  const steps: string[] = [];
  for (const step of def.steps) {
    if (typeof step !== "string" || step.length === 0 || step.length > 128) return null;
    steps.push(step);
  }
  for (const field of ["rewardFlux", "rewardRep"] as const) {
    const value = def[field];
    if (
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > MAX_GRANT_AMOUNT)
    ) {
      return null;
    }
  }
  let requiresCarriages: string[] | undefined;
  if (def.requiresCarriages !== undefined) {
    if (!Array.isArray(def.requiresCarriages) || def.requiresCarriages.length > 16) return null;
    const names: string[] = [];
    for (const name of def.requiresCarriages) {
      if (typeof name !== "string" || name.length === 0 || name.length > 128) return null;
      if (names.includes(name)) return null;
      names.push(name);
    }
    requiresCarriages = names;
  }
  if (!isSerializable(def)) return null;
  return {
    id: def.id,
    label: def.label,
    desc: typeof def.desc === "string" ? def.desc : "",
    repReq: typeof def.repReq === "number" ? def.repReq : 0,
    costFuel: typeof def.costFuel === "number" ? def.costFuel : 0,
    steps,
    rewardFlux: typeof def.rewardFlux === "number" ? def.rewardFlux : 0,
    rewardRep: typeof def.rewardRep === "number" ? def.rewardRep : 0,
    once: def.once === true,
    ...(requiresCarriages === undefined ? {} : { requiresCarriages }),
  };
}

/** Validate a serializable NodeDefinition (worker form), normalize defaults, or return null. */
export function parseNodeDef(def: unknown): NodeDefinition | null {
  if (!isRecord(def)) return null;
  if (!isValidRegId(def.id)) return null;
  if (
    typeof def.label !== "string" ||
    def.label.trim().length === 0 ||
    def.label.length > MAX_LABEL_CHARS
  ) {
    return null;
  }
  if (def.desc !== undefined && (typeof def.desc !== "string" || def.desc.length > 2048)) {
    return null;
  }
  if (
    def.exploreCost !== undefined &&
    (typeof def.exploreCost !== "number" ||
      !Number.isFinite(def.exploreCost) ||
      def.exploreCost < 0)
  ) {
    return null;
  }
  if (def.isHub !== undefined && typeof def.isHub !== "boolean") return null;
  const actions: string[] = [];
  if (def.actions !== undefined) {
    if (!Array.isArray(def.actions) || def.actions.length > 64) return null;
    for (const a of def.actions) {
      if (!isValidRegId(a)) return null;
      actions.push(a);
    }
  }
  if (!isSerializable(def)) return null;
  return {
    id: def.id,
    label: def.label,
    desc: typeof def.desc === "string" ? def.desc : "",
    exploreCost: typeof def.exploreCost === "number" ? def.exploreCost : 1,
    isHub: def.isHub === true,
    actions,
  };
}
