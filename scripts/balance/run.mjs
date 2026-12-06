// Bundles the TypeScript balance harness with esbuild (already a devDependency)
// and runs it. Usage: `pnpm balance -- --runs 5000 --policy scripted`.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const outdir = mkdtempSync(join(tmpdir(), "rift-balance-"));
const outfile = join(outdir, "run.mjs");
await build({
  entryPoints: ["scripts/balance/run.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile,
  logLevel: "silent",
});
await import(pathToFileURL(outfile).href);
