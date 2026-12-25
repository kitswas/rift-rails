// One table for what a plugin may ask for: the grant mapping and the
// player-facing notes both derive from it.
import type { GrantOp } from "./workerProtocol";

interface PermissionSpec {
  /** GrantOp kind this permission authorizes, when it maps to one. */
  grant?: GrantOp["kind"];
  /** Player-facing explanation in the cargo scanner. */
  note: string;
}

export const PLUGIN_PERMISSIONS = {
  "voyage:adjustResource": {
    grant: "adjustResource",
    note: "can add or remove Hull, Fuel, Energy, Flux or Reputation",
  },
  "voyage:executeAction": {
    grant: "executeAction",
    note: "can trigger a voyage action on your behalf",
  },
  "voyage:explore": { grant: "explore", note: "can survey the current Realm" },
  "voyage:desperate": {
    grant: "desperateScavenge",
    note: "can feed Hull plating to the Burner",
  },
  "net:fetch": { note: "can reach the network" },
} as const satisfies Record<string, PermissionSpec>;

/** Wildcard: the manifest grants every capability. */
export const WILDCARD_PERMISSION = "*";

/** Every permission a manifest may name, including the wildcard. */
export type Permission = keyof typeof PLUGIN_PERMISSIONS | typeof WILDCARD_PERMISSION;

export const KNOWN_PERMISSIONS: ReadonlySet<string> = new Set([
  WILDCARD_PERMISSION,
  ...Object.keys(PLUGIN_PERMISSIONS),
]);

function grantPermission(kind: GrantOp["kind"]): Permission {
  const entry = Object.entries(PLUGIN_PERMISSIONS).find(
    ([, spec]) => "grant" in spec && spec.grant === kind,
  );
  if (!entry) throw new Error(`no permission grants ${kind}`);
  return entry[0] as Permission;
}

/** Permission string each GrantOp kind requires (or "*"). */
export const GRANT_PERMISSIONS: Record<GrantOp["kind"], Permission> = {
  adjustResource: grantPermission("adjustResource"),
  executeAction: grantPermission("executeAction"),
  explore: grantPermission("explore"),
  desperateScavenge: grantPermission("desperateScavenge"),
};

export const PERMISSION_NOTES: Record<string, string> = {
  [WILDCARD_PERMISSION]: "can request every permission",
  ...Object.fromEntries(
    Object.entries(PLUGIN_PERMISSIONS).map(([permission, spec]) => [permission, spec.note]),
  ),
};
