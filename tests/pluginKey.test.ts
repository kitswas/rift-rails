import { describe, expect, it } from "vitest";
import { isOwnedBy, parsePluginKey, pluginKey } from "../src/game/pluginKey";

describe("pluginKey", () => {
  it("formats and parses a namespaced id", () => {
    expect(pluginKey("corvus-tutorial", "wp1")).toBe("corvus-tutorial:wp1");
    expect(parsePluginKey("corvus-tutorial:wp1")).toEqual({
      pluginId: "corvus-tutorial",
      localId: "wp1",
    });
  });

  it("keeps colons inside the local id", () => {
    expect(parsePluginKey("plugin:action:variant")).toEqual({
      pluginId: "plugin",
      localId: "action:variant",
    });
  });

  it("rejects ids without both parts", () => {
    expect(parsePluginKey("plain")).toBeNull();
    expect(parsePluginKey(":local")).toBeNull();
    expect(parsePluginKey("plugin:")).toBeNull();
  });

  it("matches only the exact plugin prefix", () => {
    expect(isOwnedBy("plug:thing", "plug")).toBe(true);
    expect(isOwnedBy("plugin:thing", "plug")).toBe(false);
    expect(isOwnedBy("plug:", "plug")).toBe(false);
  });
});
