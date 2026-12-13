// Shared value guards. One home for checks used by host, save and registry code.

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function finiteNum(value: unknown, fallback: number): number {
  return isFiniteNum(value) ? value : fallback;
}

export function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function isStringArray(v: unknown, maxLen = Number.POSITIVE_INFINITY): v is string[] {
  return Array.isArray(v) && v.length <= maxLen && v.every((item) => typeof item === "string");
}
