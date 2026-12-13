/**
 * Plugin-scoped ids are `<pluginId>:<localId>`. Plugin ids never contain a
 * colon (see manifest ID_RE); local ids may, so parsing stops at the first.
 */
export function pluginKey(pluginId: string, localId: string): string {
  return `${pluginId}:${localId}`;
}

export function parsePluginKey(key: string): { pluginId: string; localId: string } | null {
  const separator = key.indexOf(":");
  if (separator <= 0 || separator === key.length - 1) return null;
  return { pluginId: key.slice(0, separator), localId: key.slice(separator + 1) };
}

export function isOwnedBy(key: string, pluginId: string): boolean {
  return parsePluginKey(key)?.pluginId === pluginId;
}
