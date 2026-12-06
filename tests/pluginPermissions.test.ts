import { describe, expect, it } from "vitest";
import {
  GRANT_PERMISSIONS,
  KNOWN_PERMISSIONS,
  PERMISSION_NOTES,
  PLUGIN_PERMISSIONS,
  WILDCARD_PERMISSION,
} from "../src/game/pluginPermissions";
import { ADJUSTABLE_RESOURCES } from "../src/game/resources";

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

  it("has one home for adjustable resources", () => {
    expect([...ADJUSTABLE_RESOURCES].sort()).toEqual(["energy", "flux", "fuel", "hull", "rep"]);
  });
});
