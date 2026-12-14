import { GAME_DATA } from "../../src/game/data";
import { Registry } from "../../src/game/registry";

/**
 * Registry seeded from the shipped content graph, for tests that need the real
 * actions/nodes/yard/missions. Tests register plugin or fixture entries on top;
 * difficulty is never registered here.
 */
export function contentRegistry(): Registry {
  return Registry.from(GAME_DATA);
}
