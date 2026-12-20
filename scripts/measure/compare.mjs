// Compare two measurement reports: changed metrics and screenshot pairs.
// Usage: pnpm measure:compare <before-label-or-path> <after-label-or-path>
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function reportPath(argument) {
  if (argument.endsWith(".json")) return resolve(argument);
  return join(ROOT, "artifacts", "measure", argument, "report.json");
}

function flatten(value, path = "", out = new Map()) {
  if (Array.isArray(value)) {
    out.set(path, JSON.stringify(value));
    return out;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, path ? `${path}.${key}` : key, out);
    }
    return out;
  }
  out.set(path, value);
  return out;
}

function display(value) {
  if (typeof value === "string" && value.length > 160) return `${value.slice(0, 157)}...`;
  return String(value);
}

async function main() {
  const [beforeArg, afterArg] = process.argv.slice(2);
  if (!beforeArg || !afterArg) {
    throw new Error("Usage: pnpm measure:compare <before-label-or-path> <after-label-or-path>");
  }
  const beforeFile = reportPath(beforeArg);
  const afterFile = reportPath(afterArg);
  const before = JSON.parse(await readFile(beforeFile, "utf8"));
  const after = JSON.parse(await readFile(afterFile, "utf8"));

  const beforeFlat = flatten({ scenarios: before.scenarios });
  const afterFlat = flatten({ scenarios: after.scenarios });
  const keys = [...new Set([...beforeFlat.keys(), ...afterFlat.keys()])].sort();
  const changes = [];
  for (const key of keys) {
    const a = beforeFlat.get(key);
    const b = afterFlat.get(key);
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ key, before: a, after: b });
  }

  console.log(`before: ${beforeFile}`);
  console.log(`after:  ${afterFile}`);
  console.log(`changed metrics: ${changes.length}`);
  for (const change of changes) {
    console.log(`  ${change.key}`);
    console.log(`    before: ${display(change.before)}`);
    console.log(`    after:  ${display(change.after)}`);
  }

  const beforeDir = join(dirname(beforeFile), "shots");
  const afterDir = join(dirname(afterFile), "shots");
  console.log("\nscreenshot pairs (same names in both snapshots):");
  const names = new Set();
  for (const dir of [beforeDir, afterDir]) {
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir)) {
      if (file.endsWith(".png")) names.add(file);
    }
  }
  for (const name of [...names].sort()) {
    const beforeHas = existsSync(join(beforeDir, name));
    const afterHas = existsSync(join(afterDir, name));
    console.log(
      `  ${name}: ${beforeHas ? join(beforeDir, name) : "(missing)"} | ${afterHas ? join(afterDir, name) : "(missing)"}`,
    );
  }
}

await main();
