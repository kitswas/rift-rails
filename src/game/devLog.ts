// Namespaced console diagnostics: every runtime log line carries its
// subsystem prefix so a bug report says where it came from.

type Level = "info" | "warn" | "error";

const RANK: Record<Level, number> = { info: 0, warn: 1, error: 2 };

let threshold: Level = "info";

/** Raise the console threshold; tools like the balance harness run at "warn". */
export function configureDevLog(opts: { level: Level }): void {
  threshold = opts.level;
}

function emit(level: Level, namespace: string, args: unknown[]): void {
  if (RANK[level] < RANK[threshold]) return;
  console[level](`[rift-rails:${namespace}]`, ...args);
}

export const devLog = {
  info(namespace: string, ...args: unknown[]): void {
    emit("info", namespace, args);
  },
  warn(namespace: string, ...args: unknown[]): void {
    emit("warn", namespace, args);
  },
  error(namespace: string, ...args: unknown[]): void {
    emit("error", namespace, args);
  },
};
