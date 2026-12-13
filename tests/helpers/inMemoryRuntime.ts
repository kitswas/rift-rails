import type { HostMessage, PluginRuntime } from "../../src/game/workerProtocol";

/**
 * Test adapter for the PluginRuntime seam: evaluates the same assembled
 * bootstrap + entry + kickoff source the Worker adapter runs, against a fake
 * worker global. Messages cross asynchronously like a real Worker.
 */
export function createInMemoryRuntime(
  source: string,
  extraSelf: Record<string, unknown> = {},
): PluginRuntime {
  let runtime: PluginRuntime;
  const self: Record<string, unknown> = {
    postMessage: (message: unknown) => {
      queueMicrotask(() => runtime.onmessage?.({ data: message } as MessageEvent));
    },
    close: () => {},
    ...extraSelf,
  };
  runtime = {
    postMessage: (message: HostMessage) => {
      const handler = self.onmessage as ((event: { data: HostMessage }) => void) | null;
      handler?.({ data: message });
    },
    terminate: () => {},
    onmessage: null,
    onmessageerror: null,
    onerror: null,
  };
  const run = new Function("self", `"use strict";\n${source}`);
  run(self);
  return runtime;
}
