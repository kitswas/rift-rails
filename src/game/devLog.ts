// Namespaced console diagnostics: every runtime log line carries its
// subsystem prefix so a bug report says where it came from.

type Level = "debug" | "info" | "warn" | "error";

const RANK: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

// Vite defines import.meta.env; a plain esbuild bundle (balance harness) does not.
const DEV_BUILD = import.meta.env?.DEV === true;

let threshold: Level = DEV_BUILD ? "debug" : "info";

/** Raise the console threshold; tools like the balance harness run at "warn". */
export function configureDevLog(opts: { level: Level }): void {
  threshold = opts.level;
}

function emit(level: Level, namespace: string, args: unknown[]): void {
  if (RANK[level] < RANK[threshold]) return;
  console[level](`[rift-rails:${namespace}]`, ...args);
}

export const devLog = {
  debug(namespace: string, ...args: unknown[]): void {
    emit("debug", namespace, args);
  },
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
