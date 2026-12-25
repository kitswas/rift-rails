import { describe, expect, it } from "vitest";
import { buildGameData } from "../src/game/data";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import type { DeepReadonly, DifficultyId } from "../src/game/types";
import { createInitialState } from "../src/game/voyage";

function stateAt(difficulty: DifficultyId) {
  const state = createInitialState(TEST_CONTENT.config);
  state.difficulty = difficulty;
  return state;
}

function rulesFor(data: ReturnType<typeof buildGameData>, state: ReturnType<typeof stateAt>) {
  return new DifficultyModule({
    presets: data.difficulties,
    config: data.config,
    baselineSectorPoolCounts: data.sectorPoolCounts,
  }).rules(state.difficulty);
}

/** Every object reachable from `value` is frozen; functions are leaves. */
function expectFrozen(value: unknown, path = "content"): void {
  if (value === null || typeof value !== "object") return;
  expect(Object.isFrozen(value), path).toBe(true);
  for (const [key, child] of Object.entries(value)) expectFrozen(child, `${path}.${key}`);
}

describe("buildGameData", () => {
  it("defaults equal the shipped values", () => {
    expect(buildGameData().config).toEqual(TEST_CONTENT.config);
    expect(buildGameData().difficulties).toEqual(TEST_CONTENT.difficulties);
    expect(TEST_CONTENT.config.MAX_HULL).toBe(20);
    expect(TEST_CONTENT.config.START_FUEL).toBe(10);
    expect(TEST_CONTENT.difficulties.normal.label).toBe("Standard");
    expect(TEST_CONTENT.difficulties.easy.huntWinRateDelta).toBe(0.19);
    expect(TEST_CONTENT.difficulties.hard.hullDamageDelta).toBe(2);
    expect(TEST_CONTENT.actions.hunt_solitary?.label).toBe("Engage Solitary Beast");
    expect(TEST_CONTENT.text.btnExploreClosed(1)).toBe("Survey Realm (-1 EN)");
  });

  it("deep-freezes every built graph", () => {
    expectFrozen(TEST_CONTENT);
    expectFrozen(buildGameData());
  });

  it("rejects writes to content", () => {
    const content = buildGameData();
    expect(() => {
      // @ts-expect-error deliberate mutation: deep-frozen content rejects writes at runtime
      content.config.MAX_HULL = 1;
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error deliberate mutation: deep-frozen content rejects writes at runtime
      content.difficulties.hard.huntWinRateDelta = 1;
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error deliberate mutation: deep-frozen content rejects writes at runtime
      content.text.exploreName = () => "";
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error deliberate mutation: deep-frozen content rejects array writes at runtime
      content.nodes.hub!.actions.push("hub_rest");
    }).toThrow(TypeError);
  });

  it("preserves tuple shape through DeepReadonly", () => {
    const pair: DeepReadonly<[number, string]> = [1, "one"];
    const length: 2 = pair.length;
    expect(length).toBe(2);
    const [count, label] = pair;
    expect(count).toBe(1);
    expect(label).toBe("one");
    // @ts-expect-error wrong order: position 0 is a number
    const wrongOrder: DeepReadonly<[number, string]> = ["one", 1];
    expect(wrongOrder).toEqual(["one", 1]);
    // @ts-expect-error out of range: a 2-tuple has no index 2
    expect(pair[2]).toBeUndefined();
  });

  it("builds independent instances", () => {
    const a = buildGameData();
    const b = buildGameData();
    expect(a).not.toBe(b);
    expect(a.config).not.toBe(b.config);
    expect(a.difficulties.hard).not.toBe(b.difficulties.hard);
    expect(a.text).not.toBe(b.text);
    expect(a.actions).not.toBe(b.actions);
    expect(a.config).toEqual(b.config);
    expect(a.difficulties).toEqual(b.difficulties);
    expect(a.text.btnExploreClosed(1)).toBe("Survey Realm (-1 EN)");
    expect(b.text.btnExploreClosed(1)).toBe("Survey Realm (-1 EN)");
  });

  it("formats journal labels and problem tags without raw keys", () => {
    const text = buildGameData().text;
    expect(text.journalTitle).toBe("Voyage Journal");
    expect(text.journalKicker).toContain("VOYAGE JOURNAL");
    expect(text.formatJournalChapter(3)).toBe("Chapter 3");
    expect(text.formatJournalPage(2, 5)).toBe("Page 2 of 5");
    expect(text.journalPrev).toBe("Previous page");
    expect(text.journalNext).toBe("Next page");
    expect(text.journalOpen).toBe("Open Journal");
    expect(text.journalNavLabel).toBe("Journal pages");
    expect(text.formatProblemTag("supply")).toBe("Supply");
    expect(text.formatProblemTag("beasts")).toBe("Beasts");
    expect(text.formatProblemTag("ruins")).toBe("Ruins");
    expect(text.formatProblemTag("mystery")).toBe("Request");
    expect(text.formatProblemTag("__proto__")).toBe("Request");
    expect(text.formatBriefProblem("__proto__")).toBe("A local request waits for an answer.");
  });

  it("sources journal ledger row copy from the text strings", () => {
    const text = TEST_CONTENT.text;
    expect(text.journalRowWaypoint).toBe("Waypoint");
    expect(text.journalRowProblem).toBe("Problem");
    expect(text.journalRowSteps).toBe("Steps resolved");
    expect(text.journalRowRealm).toBe("Realm");
    expect(text.journalRowDifficulty).toBe("Difficulty");
    expect(text.formatJournalSteps(2, 5)).toBe("2 of 5");
  });

  it("seeds a Registry from content", () => {
    const registry = Registry.from(TEST_CONTENT);
    expect(registry.getAction("hunt_solitary")).toBe(TEST_CONTENT.actions.hunt_solitary);
    expect(registry.getNode("hub")).toBe(TEST_CONTENT.nodes.hub);
    expect(registry.getYardItem("astro")).toBe(TEST_CONTENT.yard.astro);
    expect(registry.getMission("supply_run")).toBe(TEST_CONTENT.missions.supply_run);
    expect(registry.getTheme("Crimson")).toBe(TEST_CONTENT.procedural.themes.Crimson);
  });

  it("applies difficulty overrides before actions close over them", () => {
    const state = stateAt("hard");
    const base = buildGameData();
    const overridden = buildGameData({ difficulties: { hard: { huntWinRateDelta: 0.3 } } });

    expect(overridden.difficulties.hard.label).toBe("Survival");
    expect(overridden.difficulties.hard.hullDamageDelta).toBe(2);

    const baseChance = base.actions.hunt_solitary!.probability!(
      state,
      base.config,
      rulesFor(base, state),
    );
    const overriddenChance = overridden.actions.hunt_solitary!.probability!(
      state,
      overridden.config,
      rulesFor(overridden, state),
    );
    const baseDelta = base.difficulties.hard.huntWinRateDelta ?? 0;
    expect(overriddenChance).toBeCloseTo(baseChance + (0.3 - baseDelta));
  });

  it("applies config overrides before actions close over them", () => {
    const state = stateAt("normal");
    const base = buildGameData();
    const overridden = buildGameData({
      config: { HUNT_SOLITARY_WIN_RATE: 0.9, HUNT_DEEP_WPN_REQ: 5 },
    });

    expect(overridden.actions.hunt_deep?.requires.weaponTier).toBe(5);

    const baseChance = base.actions.hunt_solitary!.probability!(
      state,
      base.config,
      rulesFor(base, state),
    );
    const overriddenChance = overridden.actions.hunt_solitary!.probability!(
      state,
      overridden.config,
      rulesFor(overridden, state),
    );
    expect(overriddenChance).toBeGreaterThan(baseChance);
  });
});
