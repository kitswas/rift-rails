// Namespaced console diagnostics: every runtime log line carries its
// subsystem prefix so a bug report says where it came from.

type Level = "info" | "warn" | "error";

function emit(level: Level, namespace: string, args: unknown[]): void {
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
