// Catalog loader for remote plugin registries: fetch -> validate -> resolve
// sources -> verify sha256. Engine/save code stays untouched; every external
// operation is injectable so callers can run fully offline.

import { ID_RE, isCompatible, parseManifest } from "./manifest";
import { KNOWN_PERMISSIONS } from "./pluginPermissions";
import type { PluginManifest } from "./manifest";
import {
  FETCH_TIMEOUT_MS,
  MAX_DESCRIPTION_CHARS,
  MAX_NAME_CHARS,
  MAX_PLUGIN_ZIP_BYTES,
  MAX_PLUGINS,
  MAX_REGISTRY_JSON_CHARS,
  MAX_SOURCE_CHARS,
  MAX_VERSION_CHARS,
} from "./policy";
import JSZip from "jszip";
import { isRecord, isStringArray } from "./guards";

export interface PluginRegistryEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  defaultEnabled: boolean;
  source: string;
  sha256: string;
  /** Zip size in bytes; drives the cargo crate's weight. */
  bytes: number;
  minApi: number;
  permissions: string[];
  /** Kept in the catalog but not offered as player cargo (e.g. session-only helpers). */
  hidden?: boolean;
  /** Mounts for one session only (e.g. the tutorial); never durable membership. */
  sessionOnly?: boolean;
}

export interface PluginRegistry {
  version: 1;
  plugins: PluginRegistryEntry[];
}

export interface RegistryDeps {
  fetchJson?: (url: string) => Promise<unknown>;
  fetchBytes?: (url: string) => Promise<ArrayBuffer>;
  digest?: (buf: ArrayBuffer) => Promise<string>;
}

export interface VerifiedPlugin {
  entry: PluginRegistryEntry;
  bytes: ArrayBuffer;
}

const REGISTRY_VERSION = 1 as const;
const MIN_PLUGINS = 1;
const SHA256_RE = /^[0-9a-f]{64}$/;
const MIN_ENTRY_API = 1;
const HASH_ALGORITHM = "SHA-256";
const ALLOWED_REGISTRY_KEYS: ReadonlySet<string> = new Set(["version", "plugins"]);
const HTTP_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);

function isBoundedText(v: unknown, maxChars: number): v is string {
  return typeof v === "string" && v.trim().length > 0 && v.length <= maxChars;
}

function parseEntry(raw: unknown): PluginRegistryEntry | null {
  if (!isRecord(raw)) return null;
  const {
    id,
    name,
    version,
    description,
    defaultEnabled,
    source,
    sha256,
    bytes,
    minApi,
    permissions,
    hidden,
    sessionOnly,
  } = raw;
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  if (!isBoundedText(name, MAX_NAME_CHARS)) return null;
  if (!isBoundedText(version, MAX_VERSION_CHARS)) return null;
  if (!isBoundedText(description, MAX_DESCRIPTION_CHARS)) return null;
  if (typeof defaultEnabled !== "boolean") return null;
  if (!isBoundedText(source, MAX_SOURCE_CHARS)) return null;
  if (typeof sha256 !== "string" || !SHA256_RE.test(sha256)) return null;
  if (
    typeof bytes !== "number" ||
    !Number.isInteger(bytes) ||
    bytes <= 0 ||
    bytes > MAX_PLUGIN_ZIP_BYTES
  ) {
    return null;
  }
  if (typeof minApi !== "number" || !Number.isInteger(minApi) || minApi < MIN_ENTRY_API) {
    return null;
  }
  if (hidden !== undefined && typeof hidden !== "boolean") return null;
  if (sessionOnly !== undefined && typeof sessionOnly !== "boolean") return null;
  if (!isStringArray(permissions)) return null;
  if (!permissions.every((p) => KNOWN_PERMISSIONS.has(p))) return null;
  return {
    id,
    name,
    version,
    description,
    defaultEnabled,
    source,
    sha256,
    bytes,
    minApi,
    permissions: [...permissions],
    ...(hidden === true ? { hidden: true } : {}),
    ...(sessionOnly === true ? { sessionOnly: true } : {}),
  };
}

/** Strict catalog shape check. Returns null rather than throwing on bad input. */
export function validatePluginRegistry(raw: unknown): PluginRegistry | null {
  if (!isRecord(raw)) return null;
  if (!Object.keys(raw).every((key) => ALLOWED_REGISTRY_KEYS.has(key))) return null;
  if (raw.version !== REGISTRY_VERSION) return null;
  if (!Array.isArray(raw.plugins)) return null;
  const pluginsRaw: unknown[] = raw.plugins;
  if (pluginsRaw.length < MIN_PLUGINS || pluginsRaw.length > MAX_PLUGINS) return null;

  const plugins: PluginRegistryEntry[] = [];
  const ids = new Set<string>();
  for (const rawEntry of pluginsRaw) {
    const entry = parseEntry(rawEntry);
    if (!entry || ids.has(entry.id)) return null;
    ids.add(entry.id);
    plugins.push(entry);
  }
  return { version: REGISTRY_VERSION, plugins };
}

/** True when the host API version satisfies the entry's declared minimum. */
export function isEntryCompatible(entry: PluginRegistryEntry): boolean {
  return isCompatible(entry);
}

/** Entries the cargo bay may offer: hidden helpers stay in the catalog only. */
export function cargoPlugins(registry: PluginRegistry): PluginRegistryEntry[] {
  return registry.plugins.filter((entry) => !entry.hidden);
}

function absoluteUrl(url: string): string {
  const base =
    typeof document !== "undefined"
      ? document.baseURI
      : typeof location !== "undefined"
        ? location.href
        : undefined;
  if (!base) return url;
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

/** Resolve a registry-provided source; only app-served http(s) URLs are allowed. */
export function resolveRegistrySource(source: string, registryUrl: string): string {
  let resolved: URL;
  try {
    resolved = new URL(source, absoluteUrl(registryUrl));
  } catch {
    throw new Error(`invalid plugin source: ${source}`);
  }
  if (!HTTP_PROTOCOLS.has(resolved.protocol)) {
    throw new Error(`unsupported plugin source scheme: ${resolved.protocol}`);
  }
  return resolved.href;
}

async function fetchWithTimeout(url: string): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching plugin registry`);
  const text = await res.text();
  if (text.length > MAX_REGISTRY_JSON_CHARS) throw new Error("plugin registry too large");
  return JSON.parse(text) as unknown;
}

export async function loadPluginRegistry(
  registryUrl: string,
  deps: RegistryDeps = {},
): Promise<PluginRegistry> {
  const url = absoluteUrl(registryUrl);
  const raw = await (deps.fetchJson ?? defaultFetchJson)(url);
  const registry = validatePluginRegistry(raw);
  if (!registry) throw new Error(`invalid plugin registry: ${url}`);
  return registry;
}

async function defaultFetchBytes(url: string): Promise<ArrayBuffer> {
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching plugin zip`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_PLUGIN_ZIP_BYTES) throw new Error("plugin zip too large");
  return buf;
}

async function defaultDigest(buf: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest(HASH_ALGORITHM, buf);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Download and verify a registry entry. The caller owns host.loadZip. */
export async function downloadVerifiedPlugin(
  entry: PluginRegistryEntry,
  registryUrl: string,
  deps: RegistryDeps = {},
): Promise<VerifiedPlugin> {
  const url = resolveRegistrySource(entry.source, registryUrl);
  const bytes = await (deps.fetchBytes ?? defaultFetchBytes)(url);
  const digest = await (deps.digest ?? defaultDigest)(bytes);
  if (digest !== entry.sha256) throw new Error(`sha256 mismatch: ${entry.id}`);
  return { entry, bytes };
}

/** Read manifest.json out of a plugin zip. */
export async function readZipManifest(bytes: ArrayBuffer): Promise<PluginManifest> {
  const zip = await JSZip.loadAsync(bytes);
  const file = zip.file("manifest.json");
  if (!file) throw new Error("manifest.json missing from zip");
  return parseManifest(JSON.parse(await file.async("string")) as unknown);
}

/**
 * Download a registry entry and prove the artifact is the one the catalog
 * describes: hash matches, and every manifest field the registry also knows
 * (id, name, version, minApi, permissions) agrees. The registry is the audited
 * catalog; the manifest inside the zip is untrusted input.
 */
export async function fetchVerifiedPluginZip(
  entry: PluginRegistryEntry,
  registryUrl: string,
  deps: RegistryDeps = {},
): Promise<ArrayBuffer> {
  const { bytes } = await downloadVerifiedPlugin(entry, registryUrl, deps);
  const manifest = await readZipManifest(bytes);
  const mismatches: string[] = [];
  if (manifest.id !== entry.id) mismatches.push("id");
  if (manifest.name !== entry.name) mismatches.push("name");
  if (manifest.version !== entry.version) mismatches.push("version");
  if (manifest.minApi !== entry.minApi) mismatches.push("minApi");
  const actual = manifest.permissions.toSorted().join(",");
  const expected = entry.permissions.toSorted().join(",");
  if (actual !== expected) mismatches.push("permissions");
  if (mismatches.length > 0) {
    throw new Error(`manifest/registry mismatch for ${entry.id}: ${mismatches.join(", ")}`);
  }
  return bytes;
}
