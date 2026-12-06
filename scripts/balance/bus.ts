// Balance harness events: the same bus messages main.ts emits, so plugins see
// the payloads they see in the real game.
import type { ActionId } from "../../src/game/types";

export type HarnessEvent =
  | { event: "beforeAction"; actionId: ActionId }
  | { event: "afterAction"; actionId: ActionId; success: boolean }
  | { event: "afterJump"; jumpCount: number }
  | { event: "onEnter"; phase: string }
  | { event: "onDeath"; phase: string }
  | { event: "onSave" };

export type HarnessEventHandler = (payload: unknown) => unknown;

export class HarnessBus {
  private readonly handlers = new Map<string, HarnessEventHandler[]>();

  on(event: string, handler: HarnessEventHandler): void {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
  }

  emit(event: string, payload: unknown): void {
    for (const handler of this.handlers.get(event) ?? []) {
      void Promise.resolve(handler(payload)).catch(() => {});
    }
  }
}
