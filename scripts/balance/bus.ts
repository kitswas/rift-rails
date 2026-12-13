// Balance harness events: the same bus messages main.ts emits, so plugins see
// the payloads they see in the real game.
import type { ActionId } from "../../src/game/types";

interface HarnessEvents {
  beforeAction: { actionId: ActionId };
  afterAction: { actionId: ActionId; success: boolean };
  afterJump: { jumpCount: number };
  afterMission: { missionId: string; label: string };
  afterMissionComplete: {
    missionId: string;
    label: string;
    rewardFlux: number;
    rewardRep: number;
  };
  onEnter: { phase: string };
  onDeath: { phase: string };
  onSave: Record<string, never>;
}

type HarnessEventName = keyof HarnessEvents;
type HarnessEventHandler = (payload: unknown) => unknown;

export class HarnessBus {
  private readonly handlers = new Map<string, HarnessEventHandler[]>();

  on(event: string, handler: HarnessEventHandler): void {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
  }

  emit<K extends HarnessEventName>(event: K, payload: HarnessEvents[K]): void {
    for (const handler of this.handlers.get(event) ?? []) {
      // Run inline so synchronous handlers keep their ordering; catch both a
      // synchronous throw and a rejected promise.
      try {
        void Promise.resolve(handler(payload)).catch(() => {});
      } catch {
        // A failing plugin handler must not abort the balance run.
      }
    }
  }
}
