import { describe, expect, it } from "vitest";
import {
  GRANT_PERMISSIONS,
  KNOWN_PERMISSIONS,
  PERMISSION_NOTES,
  PLUGIN_PERMISSIONS,
  WILDCARD_PERMISSION,
} from "../src/game/pluginPermissions";
import { NUMERIC_RESOURCES } from "../src/game/types";

describe("plugin vocabulary tables", () => {
  it("derives one grant permission per GrantOp kind", () => {
    expect(GRANT_PERMISSIONS).toEqual({
      adjustResource: "voyage:adjustResource",
      executeAction: "voyage:executeAction",
      explore: "voyage:explore",
      desperateScavenge: "voyage:desperate",
    });
  });

  it("keeps every grant and note in the known set", () => {
    for (const permission of Object.values(GRANT_PERMISSIONS)) {
      expect(KNOWN_PERMISSIONS.has(permission)).toBe(true);
    }
    for (const permission of Object.keys(PLUGIN_PERMISSIONS)) {
      expect(PERMISSION_NOTES[permission]).toBeTruthy();
    }
    expect(KNOWN_PERMISSIONS.has(WILDCARD_PERMISSION)).toBe(true);
    expect(PERMISSION_NOTES[WILDCARD_PERMISSION]).toBeTruthy();
  });

  it("describes each permission in plain language", () => {
    expect(PERMISSION_NOTES).toEqual({
      "*": "Can request every permission",
      "voyage:adjustResource": "Can add or remove Hull, Fuel, Energy, Flux, or Reputation",
      "voyage:executeAction": "Can trigger a Voyage action for you",
      "voyage:explore": "Can survey the current Realm",
      "voyage:desperate": "Can feed Hull plating to the Burner",
      "net:fetch": "Can access the network",
    });
  });

  it("has one home for adjustable resources", () => {
    expect([...NUMERIC_RESOURCES].sort()).toEqual(["energy", "flux", "fuel", "hull", "rep"]);
  });
});
