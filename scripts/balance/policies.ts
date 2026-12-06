// Player models for the balance harness. A policy only sees legal actions, so
// new actions, nodes and plugins are picked up automatically.
import type { ActionId } from "../../src/game/types";
import type { BalanceDriver, LegalAction } from "./harness";
import { mulberry32 } from "./harness";

export interface Policy {
  readonly name: string;
  choose(actions: LegalAction[], driver: BalanceDriver): LegalAction;
}

/** Uniform random choice: the floor, useful to sanity-check the driver. */
export class RandomPolicy implements Policy {
  readonly name = "random";
  private readonly rng: () => number;

  constructor(seed: number) {
    this.rng = mulberry32(seed);
  }

  choose(actions: LegalAction[]): LegalAction {
    const index = Math.min(actions.length - 1, Math.floor(this.rng() * actions.length));
    const action = actions[index];
    if (!action) throw new Error("RandomPolicy received no legal actions");
    return action;
  }
}

/** Per-node action preference for the canonical early-game line. */
const NODE_ACTION_PREFERENCE: Record<string, ActionId[]> = {
  res: ["res_siphon", "res_harvest"],
  hunt: ["hunt_solitary"],
  maze: ["maze_blast"],
  hub: ["hub_quest_easy", "hub_fuel", "hub_rest"],
};

export interface ScriptedOptions {
  /** Explore and use hub services. Off keeps hubs out of drift measurements. */
  hubServices?: boolean;
}

/**
 * The documented early line: survey, then siphon/solitary/blast, jump when out
 * of energy. Deterministic, so it doubles as the analytic drift check.
 */
export class ScriptedPolicy implements Policy {
  readonly name = "scripted";
  private readonly hubServices: boolean;

  constructor(options: ScriptedOptions = {}) {
    this.hubServices = options.hubServices ?? false;
  }

  choose(actions: LegalAction[], driver: BalanceDriver): LegalAction {
    const snap = driver.snapshot();
    const jump = actions.find((action) => action.kind === "jump");

    if (!this.hubServices && snap.dimId === "hub" && jump) return jump;

    const explore = actions.find((action) => action.kind === "explore");
    if (explore) return explore;

    const menuActions = actions.filter((action) => action.kind === "menu");
    const phase = driver.phase();
    if (phase === "YARD_ROOT" || phase === "YARD_CATEGORY") {
      // Never shop in phase 1: leave the depot to avoid menu loops.
      const exit = menuActions.find((action) =>
        /leave|back/i.test(driver.menu[action.index]?.label ?? ""),
      );
      if (exit) return exit;
    }
    for (const preferred of NODE_ACTION_PREFERENCE[snap.dimId] ?? []) {
      const match = menuActions.find((action) => driver.menu[action.index]?.actId === preferred);
      if (match) return match;
    }
    if (menuActions[0]) return menuActions[0];
    if (jump) return jump;

    const desperate = actions.find((action) => action.kind === "desperate");
    if (desperate) return desperate;

    const first = actions[0];
    if (!first) throw new Error("ScriptedPolicy received no legal actions");
    return first;
  }
}
