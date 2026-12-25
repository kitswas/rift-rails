// Build plugin zips from TypeScript sources. Deterministic: fixed entry order,
// fixed timestamps, unix platform attributes, level-9 deflate. Committed zips
// are verified fresh by CI (pnpm plugins:build + git diff --exit-code).
//
// The registry is the audited catalog the game trusts at runtime. Here it is
// generated from packages/*/manifest.json and validated with the same schema
// the browser enforces, so a broken manifest fails the build instead of
// silently emptying the catalog at play time.
import { build } from "esbuild";
import JSZip from "jszip";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ZIP_DATE = new Date(Date.UTC(2000, 0, 1));
const OUT_DIR = join("public", "plugins");
const DEFAULT_ENTRY = "main.js";

/** Import the TypeScript registry validator in Node: bundle it, then import the bundle. */
async function loadValidator() {
  const bundled = await build({
    entryPoints: [join("src", "game", "pluginRegistry.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    logLevel: "silent",
  });
  const encoded = Buffer.from(bundled.outputFiles[0].contents).toString("base64");
  const mod = await import(`data:text/javascript;base64,${encoded}`);
  return mod.validatePluginRegistry;
}

const validatePluginRegistry = await loadValidator();

// Discover plugins instead of keeping a list: a new packages/<id> just works.
const ids = readdirSync("packages")
  .filter((id) => {
    try {
      return statSync(join("packages", id, "manifest.json")).isFile();
    } catch {
      return false;
    }
  })
  .sort();

const plugins = [];
for (const id of ids) {
  const manifest = readFileSync(join("packages", id, "manifest.json"), "utf8").replace(
    /\r\n/g,
    "\n",
  );
  const meta = JSON.parse(manifest);
  if (meta.id !== id) {
    throw new Error(`manifest id "${meta.id}" does not match directory "${id}"`);
  }
  const entry = typeof meta.entry === "string" ? meta.entry : DEFAULT_ENTRY;

  const result = await build({
    entryPoints: [join("packages", id, "main.ts")],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    write: false,
    logLevel: "warning",
  });
  const code = result.outputFiles[0].text;

  const zip = new JSZip();
  zip.file(entry, code, { date: ZIP_DATE });
  zip.file("manifest.json", manifest, { date: ZIP_DATE });
  const buffer = await zip.generateAsync({
    type: "nodebuffer",
    platform: "unix",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });

  // Read the artifact back: it must contain the manifest and the entry it names.
  const check = await JSZip.loadAsync(buffer);
  const packedManifest = check.file("manifest.json");
  if (!packedManifest) throw new Error(`${id}: manifest.json missing from built zip`);
  const packed = JSON.parse(await packedManifest.async("string"));
  if (packed.id !== id) throw new Error(`${id}: packed manifest id is ${packed.id}`);
  if (!check.file(entry)) throw new Error(`${id}: entry "${entry}" missing from built zip`);

  const out = join(OUT_DIR, `${id}.zip`);
  writeFileSync(out, buffer);
  console.log(`built ${out}`);

  plugins.push({
    id: meta.id,
    name: meta.name,
    version: meta.version,
    description: meta.description,
    defaultEnabled: meta.defaultEnabled,
    ...(meta.hidden === true ? { hidden: true } : {}),
    ...(meta.sessionOnly === true ? { sessionOnly: true } : {}),
    source: `./${id}.zip`,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    bytes: buffer.length,
    minApi: meta.minApi,
    permissions: meta.permissions,
  });
}

// Remove zips whose plugin no longer exists, so the catalog stays the only list.
for (const file of readdirSync(OUT_DIR)) {
  const match = /^(.+)\.zip$/.exec(file);
  if (match && !ids.includes(match[1])) {
    rmSync(join(OUT_DIR, file));
    console.log(`removed stale ${join(OUT_DIR, file)}`);
  }
}

const registry = { version: 1, plugins };
const validated = validatePluginRegistry(registry);
if (!validated) {
  throw new Error("assembled plugin registry does not pass the runtime schema");
}

writeFileSync(join(OUT_DIR, "registry.json"), `${JSON.stringify(validated, null, 2)}\n`);
console.log(`wrote ${join(OUT_DIR, "registry.json")} (${plugins.length} plugins)`);
