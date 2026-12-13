// One shape for injected clocks and scheduling. Tests pass fakes; the game
// gets browser defaults, so no caller has to branch on whether a hook exists.

export interface TimerDeps {
  setTimeoutFn?: (cb: () => void, ms: number) => number;
  clearTimeoutFn?: (id: number) => void;
}

export interface FrameDeps {
  requestFrame?: (cb: (now: number) => void) => number;
  cancelFrame?: (id: number) => void;
}

export interface Timers {
  setTimeoutFn: (cb: () => void, ms: number) => number;
  clearTimeoutFn: (id: number) => void;
}

export function makeTimers(deps: TimerDeps = {}): Timers {
  return {
    setTimeoutFn: deps.setTimeoutFn ?? ((cb, ms) => globalThis.setTimeout(cb, ms)),
    clearTimeoutFn: deps.clearTimeoutFn ?? ((id) => globalThis.clearTimeout(id)),
  };
}
