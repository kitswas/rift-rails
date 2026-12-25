import { describe, expect, it, vi } from "vitest";
import { EngineService } from "../src/game/engine";
import type { EngineDeps } from "../src/game/engine";
import { TEST_CONTENT } from "./helpers/content";
import { DifficultyModule } from "../src/game/difficulty";
import { Registry } from "../src/game/registry";
import { SaveSystem } from "../src/game/save";
import { VoyageArchive } from "../src/game/archive";
import { ConduitDeck } from "../src/game/conduit";
import { Voyage } from "../src/game/voyage";

describe("EngineService corrupt save recovery", () => {
  it("clears an unreadable save and logs before starting a fresh voyage", () => {
    const values = new Map([[VoyageArchive.STORAGE_KEY, "{broken json"]]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    const registry = new Registry();
    const conduit = new ConduitDeck({
      runway: TEST_CONTENT.runway,
      sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
      waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
      adjectives: TEST_CONTENT.procedural.adjectives,
      nouns: TEST_CONTENT.procedural.nouns,
      random: () => 0.5,
    });
    conduit.init();
    const difficulty = new DifficultyModule({
      presets: TEST_CONTENT.difficulties,
      config: TEST_CONTENT.config,
    });
    const voyage = new Voyage(registry, TEST_CONTENT.config, conduit, difficulty);
    const save = new SaveSystem({ storage, voyage });
    const logs: string[] = [];
    const deps: EngineDeps = {
      syncUI: () => {},
      addMenuItem: () => "",
      clearMenu: () => {},
      syncActiveMenu: () => {},
      syncSensors: () => {},
      syncSettings: () => {},
      disableAllButtons: () => {},
      setChoices: () => {},
      resetNav: () => {},
      appendLog: (message) => logs.push(message),
    };
    const engine = new EngineService({
      registry,
      config: TEST_CONTENT.config,
      voyage,
      difficulty,
      deps,
      save,
      text: TEST_CONTENT.text,
      phases: TEST_CONTENT.phases,
      transitions: TEST_CONTENT.transitions,
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      engine.ignite();

      expect(storage.getItem(VoyageArchive.STORAGE_KEY)).toBeNull();
      expect(voyage.getPhase()).toBe("IDLE");
      expect(logs).toContain("Auto-save unreadable; starting a new voyage.");
      expect(warn).toHaveBeenCalledWith(
        "[rift-rails:archive]",
        "deleting unreadable save: invalid JSON",
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps the archive and resumes a terminal save into the terminal phase", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    const registry = new Registry();
    const conduit = new ConduitDeck({
      runway: TEST_CONTENT.runway,
      sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
      waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
      adjectives: TEST_CONTENT.procedural.adjectives,
      nouns: TEST_CONTENT.procedural.nouns,
      random: () => 0.5,
    });
    conduit.init();
    const difficulty = new DifficultyModule({
      presets: TEST_CONTENT.difficulties,
      config: TEST_CONTENT.config,
    });
    const voyage = new Voyage(registry, TEST_CONTENT.config, conduit, difficulty);
    const save = new SaveSystem({ storage, voyage });
    const wrecks: string[] = [];
    const engine = new EngineService({
      registry,
      config: TEST_CONTENT.config,
      voyage,
      difficulty,
      deps: {
        syncUI: () => {},
        addMenuItem: () => "",
        clearMenu: () => {},
        syncActiveMenu: () => {},
        syncSensors: () => {},
        syncSettings: () => {},
        disableAllButtons: () => {},
        showWreck: (message) => wrecks.push(message),
        setChoices: () => {},
        resetNav: () => {},
        appendLog: () => {},
      },
      save,
      text: TEST_CONTENT.text,
      phases: TEST_CONTENT.phases,
      transitions: TEST_CONTENT.transitions,
    });

    voyage.state.hull = 0;
    save.save();

    engine.lockdownGameOver("TRAIN WRECKED.");

    expect(storage.getItem(VoyageArchive.STORAGE_KEY)).not.toBeNull();
    expect(wrecks).toEqual(["TRAIN WRECKED."]);

    engine.ignite();

    // Resuming must not hand back a playable wreck; the phase machine reopens
    // the wreck screen from here in the app.
    expect(voyage.getPhase()).toBe("DEAD");
    expect(storage.getItem(VoyageArchive.STORAGE_KEY)).not.toBeNull();
  });

  it("reads the archive once across the title, Continue and ignite", () => {
    const values = new Map<string, string>();
    let reads = 0;
    const storage = {
      getItem: (key: string) => {
        if (key === VoyageArchive.STORAGE_KEY) reads += 1;
        return values.get(key) ?? null;
      },
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    const registry = new Registry();
    const conduit = new ConduitDeck({
      runway: TEST_CONTENT.runway,
      sectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
      waypointHubInterval: TEST_CONTENT.config.WAYPOINT_HUB_INTERVAL,
      adjectives: TEST_CONTENT.procedural.adjectives,
      nouns: TEST_CONTENT.procedural.nouns,
      random: () => 0.5,
    });
    conduit.init();
    const difficulty = new DifficultyModule({
      presets: TEST_CONTENT.difficulties,
      config: TEST_CONTENT.config,
    });
    const voyage = new Voyage(registry, TEST_CONTENT.config, conduit, difficulty);
    const save = new SaveSystem({ storage, voyage });
    save.save();
    reads = 0;

    // Title Continue label.
    const saved = save.hasSave() ? save.load() : null;
    // Continue handler.
    if (save.hasSave()) save.load();

    const engine = new EngineService({
      registry,
      config: TEST_CONTENT.config,
      voyage,
      difficulty,
      deps: {
        syncUI: () => {},
        addMenuItem: () => "",
        clearMenu: () => {},
        syncActiveMenu: () => {},
        syncSensors: () => {},
        syncSettings: () => {},
        disableAllButtons: () => {},
        setChoices: () => {},
        resetNav: () => {},
        appendLog: () => {},
      },
      save,
      text: TEST_CONTENT.text,
      phases: TEST_CONTENT.phases,
      transitions: TEST_CONTENT.transitions,
    });
    const load = vi.spyOn(save, "load");
    engine.ignite(undefined, saved);

    expect(saved).not.toBeNull();
    expect(load).not.toHaveBeenCalled();
    expect(reads).toBe(1);
  });
});
