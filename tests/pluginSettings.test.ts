import { describe, expect, it } from "vitest";
import { ENABLED_KEY, PluginSettings } from "../src/game/pluginSettings";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

const stored = (storage: ReturnType<typeof fakeStorage>): string[] =>
  JSON.parse(storage.map.get(ENABLED_KEY) ?? "[]") as string[];

describe("PluginSettings", () => {
  it("serializes concurrent mutations without losing one", async () => {
    const storage = fakeStorage();
    const settings = new PluginSettings(storage);
    await Promise.all([
      settings.enable("a"),
      settings.enable("b"),
      settings.enable("c"),
      settings.disable("b"),
    ]);
    expect(stored(storage).sort()).toEqual(["a", "c"]);
  });

  it("replaces the whole list through setAll", async () => {
    const storage = fakeStorage({ [ENABLED_KEY]: JSON.stringify(["old"]) });
    const settings = new PluginSettings(storage);
    await settings.setAll(["new-1", "new-2"]);
    expect(stored(storage)).toEqual(["new-1", "new-2"]);
  });

  it("notifies subscribers until they unsubscribe", async () => {
    const settings = new PluginSettings(fakeStorage());
    const seen: string[][] = [];
    const off = settings.subscribe((snapshot) => seen.push(snapshot.enabled));
    await settings.enable("x");
    off();
    await settings.enable("y");
    expect(seen).toEqual([["x"]]);
  });

  it("knows whether a list was ever stored", () => {
    expect(new PluginSettings(fakeStorage()).hasStoredList()).toBe(false);
    expect(new PluginSettings(fakeStorage({ [ENABLED_KEY]: "[]" })).hasStoredList()).toBe(true);
  });

  it("survives unavailable storage", async () => {
    const settings = new PluginSettings({
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    });
    await expect(settings.enable("a")).resolves.toBeUndefined();
  });

  it("walks one lifecycle per plugin", async () => {
    const settings = new PluginSettings(fakeStorage());
    expect(settings.lifecycleOf("p")).toBe("available");

    settings.markVerifying("p");
    expect(settings.lifecycleOf("p")).toBe("verifying");

    settings.markVerified("p");
    expect(settings.lifecycleOf("p")).toBe("verified");

    await settings.enable("p");
    expect(settings.lifecycleOf("p")).toBe("enabled");

    settings.markMounted("p");
    expect(settings.lifecycleOf("p")).toBe("ready");

    await settings.disable("p");
    settings.markStopped("p");
    expect(settings.lifecycleOf("p")).toBe("stopped");

    settings.markFailed("p", "sha256 mismatch");
    expect(settings.lifecycleOf("p")).toBe("failed");

    settings.markVerifying("p");
    expect(settings.lifecycleOf("p")).toBe("verifying");
  });

  it("clears a failure reason when a plugin mounts", () => {
    const settings = new PluginSettings(fakeStorage());
    settings.markFailed("p", "sha256 mismatch");
    settings.markMounted("p");
    expect(settings.stateOf("p").reason).toBe("");
    expect(settings.lifecycleOf("p")).toBe("ready");
  });

  it("derives a snapshot the UI and save can read", async () => {
    const settings = new PluginSettings(fakeStorage());
    await settings.enable("p");
    settings.markVerified("p");
    const snapshot = settings.snapshot();
    expect(snapshot.enabled).toEqual(["p"]);
    expect(snapshot.states["p"]?.verified).toBe(true);
  });
});
