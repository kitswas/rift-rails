// Player-facing browser playtest: drives the real game UI with Playwright
// clicks/keyboard and reports engagement metrics. Not a unit test: state is
// only ever changed through visible controls. Usage:
//   pnpm playtest --runs 5 --difficulty normal --burn-order plating --seed 24301
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_DIR = join(ROOT, "artifacts", "playtest");
const USAGE =
  "Usage: pnpm playtest [--runs N] [--seed S] [--difficulty normal|easy|hard] [--burn-order plating|parts] [--concurrency N] [--max-jumps N]";
const DIFFICULTY_LABELS = { easy: "Casual", normal: "Standard", hard: "Survival" };
const BURN_ORDERS = {
  plating: ["plating", "module", "carriage"],
  parts: ["module", "carriage", "plating"],
};
const BURN_BUTTONS = {
  plating: "#btn-burn-plating",
  module: "#btn-burn-module",
  carriage: "#btn-burn-carriage",
};
// Base action per Brief clue (the trait chip text); plugin actions match by id.
const TRAIT_TO_ACTION = {
  vapor: "res_siphon",
  surface: "res_harvest",
  iron: "res_drill",
  force: "maze_blast",
  core: "maze_map_fuel",
  artifact: "maze_map_flux",
  solitude: "hunt_solitary",
  pack: "hunt_pack",
  deep: "hunt_deep",
};
// Menu hops, never clicked: they leave the encounter for depot/board sub-menus.
const MENU_ACTIONS = new Set(["hub_mission", "hub_yard"]);
const MENU_LABELS = /^visit the (depot|mission board)$/i;
const ACTION_PREFIXES = ["res_", "hunt_", "maze_", "hub_"];
const VIEWPORT = { width: 1280, height: 800 };

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function parseArgs(argv) {
  const opts = {
    runs: 3,
    seed: 24301,
    difficulty: "normal",
    burnOrder: "plating",
    concurrency: 3,
    maxJumps: 120,
  };
  const int = (name, value) => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`bad ${name}: ${value}\n${USAGE}`);
    return parsed;
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`missing value for ${flag}\n${USAGE}`);
    i++;
    switch (flag) {
      case "--runs":
        opts.runs = int(flag, value);
        break;
      case "--seed":
        opts.seed = int(flag, value);
        break;
      case "--difficulty":
        if (!(value in DIFFICULTY_LABELS)) throw new Error(`bad --difficulty: ${value}\n${USAGE}`);
        opts.difficulty = value;
        break;
      case "--burn-order":
        if (!(value in BURN_ORDERS)) throw new Error(`bad --burn-order: ${value}\n${USAGE}`);
        opts.burnOrder = value;
        break;
      case "--concurrency":
        opts.concurrency = Math.max(1, int(flag, value));
        break;
      case "--max-jumps":
        opts.maxJumps = Math.max(1, int(flag, value));
        break;
      default:
        throw new Error(`unknown argument: ${flag}\n${USAGE}`);
    }
  }
  if (opts.runs < 1) throw new Error(`--runs must be at least 1\n${USAGE}`);
  opts.concurrency = Math.min(opts.concurrency, opts.runs);
  return opts;
}

function hashSeed(value) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

/** Runs in the page before app code: replaces Math.random with a seeded mulberry32. */
function seedRandom(seed) {
  let state = seed >>> 0;
  Math.random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

async function startDevServer() {
  const port = await freePort();
  const viteBin = join(ROOT, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(
    process.execPath,
    [viteBin, "--port", String(port), "--strictPort", "--host", "127.0.0.1"],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  let log = "";
  let exited = null;
  child.stdout.on("data", (chunk) => {
    log += chunk;
  });
  child.stderr.on("data", (chunk) => {
    log += chunk;
  });
  child.on("exit", (code, signal) => {
    exited = { code, signal };
  });
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + 45000;
  let ready = false;
  while (Date.now() < deadline) {
    if (exited)
      throw new Error(`vite dev server exited early (${JSON.stringify(exited)}):\n${log}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // server not accepting yet
    }
    await sleep(150);
  }
  if (!ready) {
    await stopDevServer(child);
    throw new Error(`vite dev server did not become ready on ${url}:\n${log}`);
  }
  return { child, url, port };
}

async function stopDevServer(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      child.kill();
    }
  } else {
    child.kill("SIGTERM");
  }
  await Promise.race([once(child, "exit"), sleep(3000)]).catch(() => {});
  if (child.exitCode === null) child.kill("SIGKILL");
}

function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function numberFrom(text) {
  const match = /\d+/.exec(String(text ?? ""));
  return match ? Number(match[0]) : null;
}

function unqualify(actionId) {
  const colon = actionId.lastIndexOf(":");
  return (colon >= 0 ? actionId.slice(colon + 1) : actionId).toLowerCase();
}

/** Short verb key for a clicked ticket id, e.g. res_siphon -> siphon. */
function verbOf(actionId) {
  let id = unqualify(actionId);
  for (const prefix of ACTION_PREFIXES) {
    if (id.startsWith(prefix)) {
      id = id.slice(prefix.length);
      break;
    }
  }
  return id || unqualify(actionId);
}

function isMenuTicket(ticket) {
  return MENU_ACTIONS.has(ticket.actId) || MENU_LABELS.test(ticket.label);
}

function escapeAttr(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Read the visible screen shells plus the HUD without touching app state. */
async function readScreen(page) {
  return page.evaluate(() => {
    const visible = (node) => {
      if (!(node instanceof HTMLElement)) return false;
      if (node.hidden) return false;
      const style = getComputedStyle(node);
      return style.display !== "none" && style.visibility !== "hidden";
    };
    const text = (id) => (document.getElementById(id)?.textContent ?? "").trim();
    const wreck = document.getElementById("wreck-screen");
    const cutscene = document.getElementById("cutscene-overlay");
    const nav = document.getElementById("nav-screen");
    return {
      wreckVisible: visible(wreck),
      wreckMode: wreck?.dataset.mode ?? null,
      wreckTitle: text("wreck-title"),
      cutsceneVisible: visible(cutscene),
      navVisible: visible(nav),
      sector: text("stat-sector"),
      location: text("location-name"),
      hull: text("stat-hull"),
      fuel: text("stat-fuel"),
      energy: text("stat-energy"),
      flux: text("stat-flux"),
    };
  });
}

/** Read the Brief panel and encounter tickets from the DOM. */
async function readEncounter(page) {
  return page.evaluate(() => {
    const clean = (value) =>
      String(value ?? "")
        .replace(/\s+/g, " ")
        .trim();
    const briefRoot = document.querySelector("#brief-slot .brief");
    const brief = briefRoot
      ? {
          present: true,
          title: clean(briefRoot.querySelector(".brief-title")?.textContent),
          kicker: clean(briefRoot.querySelector(".brief-kicker")?.textContent),
          clue: clean(briefRoot.querySelector(".trait-chip")?.textContent),
          step: clean(briefRoot.querySelector(".brief-step")?.textContent),
          resolved: !!briefRoot.querySelector(".brief-resolved"),
        }
      : { present: false };
    const tickets = Array.from(
      document.querySelectorAll("#encounter-choices button.action-ticket"),
    ).map((button) => ({
      actId: button.dataset.actId ?? "",
      label: clean(button.querySelector(".action-name")?.textContent ?? button.textContent),
      disabled: button.disabled,
      odds: clean(button.querySelector(".action-odds")?.textContent),
    }));
    return { brief, tickets };
  });
}

async function readWreck(page) {
  return page.evaluate(() => {
    const text = (id) => (document.getElementById(id)?.textContent ?? "").trim();
    return {
      title: text("wreck-title"),
      kicker: text("wreck-kicker"),
      cause: text("wreck-cause"),
      waypoint: text("wreck-waypoint"),
      hull: text("wreck-hull"),
      fuel: text("wreck-fuel"),
      flux: text("wreck-flux"),
      rep: text("wreck-rep"),
      difficulty: text("wreck-difficulty"),
      newVoyageLabel: text("btn-new-voyage"),
    };
  });
}

/** Close cutscenes and Chapter Summary modals until no blocking overlay remains. */
async function handleOverlays(page, stats, friction) {
  for (let guard = 0; guard < 40; guard++) {
    const screen = await readScreen(page);
    if (screen.cutsceneVisible) {
      const primary = page.locator("#cutscene-btn-a");
      const secondary = page.locator("#cutscene-btn-b");
      if (await primary.isVisible()) {
        await primary.click({ timeout: 5000 });
      } else if (await secondary.isVisible()) {
        await secondary.click({ timeout: 5000 });
      } else {
        friction.push("cutscene overlay visible with no clickable advance button");
        return;
      }
      stats.cutscenesAdvanced++;
      await page.waitForTimeout(60);
      continue;
    }
    if (screen.wreckVisible && screen.wreckMode === "chapter") {
      const continueButton = page.locator("#btn-new-voyage");
      await continueButton.click({ timeout: 5000 });
      stats.chaptersClosed++;
      await page
        .locator("#wreck-screen")
        .waitFor({ state: "hidden", timeout: 4000 })
        .catch(() => friction.push("chapter summary did not close after Continue Voyage"));
      continue;
    }
    if (screen.navVisible) {
      const node = page.locator("#nav-vector .compass-node").first();
      if (await node.isVisible()) {
        await node
          .click({ timeout: 5000 })
          .catch(() => friction.push("nav compass node click failed"));
        stats.navChoicesPicked++;
        await page.waitForTimeout(150);
        continue;
      }
    }
    return screen;
  }
  friction.push("overlay handler hit guard limit");
  return readScreen(page);
}

/** Pick the Brief's target ticket if it is offered; otherwise an enabled ticket. */
function chooseTicket(brief, tickets, hud) {
  const enabled = tickets.filter((ticket) => !ticket.disabled && !isMenuTicket(ticket));
  if (enabled.length === 0) return null;
  if (brief.present && !brief.resolved) {
    const clue = brief.clue.toLowerCase();
    const targetAction = TRAIT_TO_ACTION[clue];
    const clueKey = clue.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const byTarget = targetAction
      ? enabled.find((ticket) => unqualify(ticket.actId) === targetAction)
      : undefined;
    if (byTarget) return { ticket: byTarget, matched: true };
    const byId = enabled.find((ticket) => {
      const id = unqualify(ticket.actId);
      if (!id || !clueKey) return false;
      return (
        id === clueKey ||
        id.endsWith(`_${clueKey}`) ||
        clueKey.endsWith(`_${id}`) ||
        id.split("_").includes(clueKey)
      );
    });
    if (byId) return { ticket: byId, matched: true };
    const byLabel = enabled.find((ticket) => ticket.label.toLowerCase().includes(clue));
    if (byLabel) return { ticket: byLabel, matched: true };
    return { ticket: enabled[0], matched: false };
  }
  if (brief.present) return { ticket: enabled[0], matched: false };
  // No Brief means a Hub: service tickets only. Repair when Hull is actually
  // missing, otherwise refuel; an unknown enabled ticket is taken as-is.
  const byId = (id) => enabled.find((ticket) => unqualify(ticket.actId) === id);
  const hullPercent = numberFrom(hud.hull);
  if (hullPercent !== null && hullPercent < 100 && byId("hub_rest")) {
    return { ticket: byId("hub_rest"), matched: false };
  }
  if (byId("hub_fuel")) return { ticket: byId("hub_fuel"), matched: false };
  if (byId("hub_rest") && hullPercent !== null && hullPercent < 100) {
    return { ticket: byId("hub_rest"), matched: false };
  }
  return { ticket: enabled[0], matched: false };
}

async function waitForJump(page, previousSector, timeout) {
  try {
    await page.waitForFunction(
      (before) => {
        const wreck = document.getElementById("wreck-screen");
        if (wreck && !wreck.hidden) return true;
        const sector = (document.getElementById("stat-sector")?.textContent ?? "").trim();
        return sector !== "" && sector !== before;
      },
      previousSector,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function runOnce(browser, baseUrl, opts, index) {
  const seed = hashSeed(`${opts.seed}:${index}`);
  const startedAt = Date.now();
  const stats = {
    chaptersClosed: 0,
    cutscenesAdvanced: 0,
    navChoicesPicked: 0,
    briefsShown: 0,
    briefsActed: 0,
    skippedBriefs: [],
    jumps: 0,
    actionClicks: { total: 0, matched: 0, other: 0, noBrief: 0 },
    actionLabels: {},
    verbs: new Set(),
    burnerFeeds: { plating: 0, module: 0, carriage: 0 },
  };
  const friction = [];
  const errors = { console: [], page: [] };
  const context = await browser.newContext({ viewport: VIEWPORT });
  await context.addInitScript(seedRandom, seed);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.page.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.console.push(message.text());
  });

  let ending = "timeout";
  let wreck = null;
  let waypoint = null;
  let finalHud = { hull: null, fuel: null, flux: null };
  let steps = 0;
  let runError = null;
  try {
    await page.goto(baseUrl, { waitUntil: "load" });
    await page.locator("#btn-new-game").waitFor({ state: "visible", timeout: 25000 });
    await page.locator("#btn-new-game").click();
    await page.locator("#departure-screen").waitFor({ state: "visible", timeout: 10000 });
    await page
      .locator(`#difficulty-grid .difficulty-card[data-preset="${opts.difficulty}"]`)
      .click();
    const radio = page.locator(`input[name="difficulty"][value="${opts.difficulty}"]`);
    if (!(await radio.isChecked())) throw new Error("difficulty radio did not check");
    await page.locator("#btn-depart").click();
    await page.locator("#game-container").waitFor({ state: "visible", timeout: 30000 });
    await page.locator("#btn-explore").waitFor({ state: "visible", timeout: 15000 });

    const maxSteps = opts.maxJumps * 40 + 400;
    while (steps < maxSteps) {
      steps++;
      let screen = await handleOverlays(page, stats, friction);
      if (screen.wreckVisible && screen.wreckMode === "wreck") {
        ending = "wreck";
        break;
      }
      if (stats.jumps > opts.maxJumps) {
        friction.push(`jump cap ${opts.maxJumps} reached`);
        break;
      }

      const explore = page.locator("#btn-explore");
      if ((await explore.isVisible()) && (await explore.isEnabled())) {
        await explore.click({ timeout: 5000 });
        await page.waitForTimeout(40);
        screen = await handleOverlays(page, stats, friction);
        if (screen.wreckVisible && screen.wreckMode === "wreck") {
          ending = "wreck";
          break;
        }
        const encounter = await readEncounter(page);
        if (encounter.brief.present) stats.briefsShown++;
        if (encounter.tickets.length === 0 && !screen.wreckVisible) {
          friction.push(`explore at ${screen.sector} produced no encounter tickets`);
        } else if (encounter.tickets.length > 0) {
          const choice = chooseTicket(encounter.brief, encounter.tickets, screen);
          if (!choice && encounter.brief.present) {
            stats.skippedBriefs.push({
              sector: screen.sector,
              kicker: encounter.brief.kicker,
              clue: encounter.brief.clue,
              step: encounter.brief.step,
              resolved: encounter.brief.resolved,
              tickets: encounter.tickets.map(
                (ticket) => `${ticket.label}${ticket.disabled ? " (disabled)" : ""}`,
              ),
            });
          }
          if (choice) {
            const { ticket } = choice;
            const ticketLocator = page.locator(
              `#encounter-choices button.action-ticket[data-act-id="${escapeAttr(ticket.actId)}"]`,
            );
            const clicked = await ticketLocator
              .click({ timeout: 5000 })
              .then(() => true)
              .catch((error) => {
                friction.push(
                  `ticket click failed (${ticket.label}): ${String(error).split("\n")[0]}`,
                );
                return false;
              });
            if (clicked) {
              stats.actionClicks.total++;
              stats.actionLabels[ticket.label] = (stats.actionLabels[ticket.label] ?? 0) + 1;
              stats.verbs.add(verbOf(ticket.actId));
              if (encounter.brief.present) {
                stats.briefsActed++;
                if (choice.matched) {
                  stats.actionClicks.matched++;
                } else {
                  stats.actionClicks.other++;
                }
              } else {
                stats.actionClicks.noBrief++;
              }
              const settled = await page
                .waitForFunction(
                  () => {
                    const wreckEl = document.getElementById("wreck-screen");
                    if (wreckEl && !wreckEl.hidden) return true;
                    return (
                      document.querySelectorAll("#encounter-choices button.action-ticket")
                        .length === 0
                    );
                  },
                  null,
                  { timeout: 5000 },
                )
                .then(() => true)
                .catch(() => false);
              if (!settled) {
                friction.push(`ticket ${ticket.label} left the encounter open at ${screen.sector}`);
              }
            }
          }
        }
        continue;
      }

      // Safety net: an encounter with enabled tickets but a disabled Survey.
      const pending = await readEncounter(page);
      if (pending.tickets.some((ticket) => !ticket.disabled && !isMenuTicket(ticket))) {
        const choice = chooseTicket(pending.brief, pending.tickets, screen);
        if (choice) {
          const ticket = choice.ticket;
          const clicked = await page
            .locator(
              `#encounter-choices button.action-ticket[data-act-id="${escapeAttr(ticket.actId)}"]`,
            )
            .click({ timeout: 5000 })
            .then(() => true)
            .catch(() => false);
          if (clicked) {
            stats.actionClicks.total++;
            stats.actionLabels[ticket.label] = (stats.actionLabels[ticket.label] ?? 0) + 1;
            stats.verbs.add(verbOf(ticket.actId));
            if (pending.brief.present) {
              stats.briefsActed++;
              if (choice.matched) stats.actionClicks.matched++;
              else stats.actionClicks.other++;
            } else {
              stats.actionClicks.noBrief++;
            }
            await page.waitForTimeout(120);
            continue;
          }
        }
      }

      const travel = page.locator("#btn-travel");
      if ((await travel.isVisible()) && (await travel.isEnabled())) {
        const previousSector = screen.sector;
        await travel.click({ timeout: 5000 });
        stats.jumps++;
        const landed = await waitForJump(page, previousSector, 20000);
        if (!landed) {
          friction.push(`jump from ${previousSector} did not land within 20s`);
          const after = await readScreen(page);
          if (!after.wreckVisible) break;
        }
        continue;
      }

      const burner = page.locator("#burner-offers");
      if (await burner.isVisible()) {
        let fed = false;
        for (const kind of BURN_ORDERS[opts.burnOrder]) {
          const button = page.locator(BURN_BUTTONS[kind]);
          if ((await button.isVisible()) && (await button.isEnabled())) {
            await button.click({ timeout: 5000 });
            stats.burnerFeeds[kind]++;
            fed = true;
            break;
          }
        }
        if (!fed) friction.push(`burner offers visible at ${screen.sector} with no enabled feed`);
        if (fed) continue;
        break;
      }

      // Nothing to click: the voyage must be ending. Wait for the wreck shell.
      await page
        .waitForFunction(
          () => {
            const wreckEl = document.getElementById("wreck-screen");
            return !!wreckEl && !wreckEl.hidden;
          },
          null,
          { timeout: 2500 },
        )
        .catch(() => {});
      screen = await handleOverlays(page, stats, friction);
      if (screen.wreckVisible && screen.wreckMode === "wreck") {
        ending = "wreck";
        break;
      }
      if (screen.wreckVisible && screen.wreckMode === "chapter") continue;
      friction.push(
        `softlock: no enabled control at ${screen.sector} (energy ${screen.energy}, fuel ${screen.fuel})`,
      );
      break;
    }
    if (steps >= maxSteps) friction.push(`step cap ${maxSteps} reached`);

    const finalScreen = await readScreen(page);
    if (finalScreen.wreckVisible && finalScreen.wreckMode === "wreck") {
      ending = "wreck";
      wreck = await readWreck(page);
      waypoint = numberFrom(wreck.waypoint) ?? numberFrom(finalScreen.sector);
      finalHud = { hull: wreck.hull, fuel: wreck.fuel, flux: wreck.flux };
      if (finalScreen.wreckTitle) {
        ending = /STRANDED/i.test(finalScreen.wreckTitle)
          ? "stranded"
          : /TRAIN WRECKED/i.test(finalScreen.wreckTitle)
            ? "wreck"
            : ending;
      }
    } else {
      ending = "timeout";
      waypoint = numberFrom(finalScreen.sector);
      finalHud = { hull: finalScreen.hull, fuel: finalScreen.fuel, flux: finalScreen.flux };
      if (friction.length === 0) {
        friction.push(`timeout without terminal wreck screen at ${finalScreen.sector}`);
      }
    }
  } catch (error) {
    runError = error instanceof Error ? `${error.message.split("\n")[0]}` : String(error);
    friction.push(`run error: ${runError}`);
    ending = "timeout";
  } finally {
    await context.close().catch(() => {});
  }

  const verbs = [...stats.verbs].sort();
  return {
    index,
    seed,
    difficulty: opts.difficulty,
    difficultyLabel: DIFFICULTY_LABELS[opts.difficulty],
    burnOrder: opts.burnOrder,
    ending,
    wreckTitle: wreck?.title ?? null,
    waypoint,
    jumps: stats.jumps,
    chaptersClosed: stats.chaptersClosed,
    briefsShown: stats.briefsShown,
    briefsActed: stats.briefsActed,
    skippedBriefs: stats.skippedBriefs,
    actionClicks: stats.actionClicks,
    actionLabels: stats.actionLabels,
    verbs,
    burnerFeeds: stats.burnerFeeds,
    final: { hull: finalHud.hull, fuel: finalHud.fuel, flux: finalHud.flux },
    wreck,
    friction,
    errors,
    error: runError,
    durationMs: Date.now() - startedAt,
  };
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function statsOf(values) {
  return {
    values,
    mean: round(mean(values)),
    median: round(median(values)),
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
  };
}

function summarize(runs) {
  const waypoints = runs.map((run) => run.waypoint).filter((value) => typeof value === "number");
  const jumps = runs.map((run) => run.jumps);
  const endings = { wreck: 0, stranded: 0, timeout: 0 };
  const burnerFeeds = { plating: 0, module: 0, carriage: 0 };
  const actionLabels = {};
  const matched = runs.reduce((sum, run) => sum + run.actionClicks.matched, 0);
  const other = runs.reduce((sum, run) => sum + run.actionClicks.other, 0);
  const noBrief = runs.reduce((sum, run) => sum + run.actionClicks.noBrief, 0);
  const totalClicks = runs.reduce((sum, run) => sum + run.actionClicks.total, 0);
  for (const run of runs) {
    endings[run.ending] = (endings[run.ending] ?? 0) + 1;
    for (const kind of Object.keys(burnerFeeds)) burnerFeeds[kind] += run.burnerFeeds[kind];
    for (const [label, count] of Object.entries(run.actionLabels)) {
      actionLabels[label] = (actionLabels[label] ?? 0) + count;
    }
  }
  const verbsPerRun = runs.map((run) => run.verbs);
  const unionVerbs = [...new Set(verbsPerRun.flat())].sort();
  return {
    runs: runs.length,
    waypoints: statsOf(waypoints),
    endings,
    jumps: statsOf(jumps),
    chaptersClosed: {
      total: runs.reduce((sum, run) => sum + run.chaptersClosed, 0),
      perRun: runs.map((run) => run.chaptersClosed),
    },
    briefs: {
      shown: runs.reduce((sum, run) => sum + run.briefsShown, 0),
      acted: runs.reduce((sum, run) => sum + run.briefsActed, 0),
      withNoEnabledTicket: runs.reduce((sum, run) => sum + run.skippedBriefs.length, 0),
    },
    actionClicks: {
      total: totalClicks,
      matched,
      other,
      noBrief,
      matchedPctOfBriefContext:
        matched + other > 0 ? round((matched / (matched + other)) * 100, 1) : null,
      labels: actionLabels,
    },
    distinctVerbs: {
      perRun: verbsPerRun.map((verbs) => verbs.length),
      mean: round(mean(verbsPerRun.map((verbs) => verbs.length))),
      union: unionVerbs,
    },
    burnerFeeds: {
      ...burnerFeeds,
      total: burnerFeeds.plating + burnerFeeds.module + burnerFeeds.carriage,
    },
    frictionRuns: runs.filter((run) => run.friction.length > 0).length,
  };
}

const fmt = (value) => (value === null || value === undefined ? "n/a" : String(value));

function printSummary(report, outPath) {
  const { meta, summary, runs } = report;
  const lines = [];
  lines.push(
    `playtest: ${meta.difficulty} (${meta.difficultyLabel}) | burn-order=${meta.burnOrder} | runs=${meta.runs} | seed=${meta.seed} | concurrency=${meta.concurrency}`,
  );
  lines.push(
    `waypoints: median=${fmt(summary.waypoints.median)} mean=${fmt(summary.waypoints.mean)} min=${fmt(summary.waypoints.min)} max=${fmt(summary.waypoints.max)}`,
  );
  lines.push(
    `endings: wreck=${summary.endings.wreck} stranded=${summary.endings.stranded} timeout=${summary.endings.timeout}`,
  );
  lines.push(
    `jumps: median=${fmt(summary.jumps.median)} mean=${fmt(summary.jumps.mean)} total=${summary.jumps.values.reduce((sum, value) => sum + value, 0)}`,
  );
  lines.push(
    `chapters closed: total=${summary.chaptersClosed.total} per-run=[${summary.chaptersClosed.perRun.join(", ")}]`,
  );
  lines.push(
    `briefs: shown=${summary.briefs.shown} acted=${summary.briefs.acted} matched=${summary.actionClicks.matched} other=${summary.actionClicks.other} (${fmt(summary.actionClicks.matchedPctOfBriefContext)}% matched in brief context) hub/no-brief clicks=${summary.actionClicks.noBrief}`,
  );
  lines.push(
    `distinct encounter verbs: mean=${fmt(summary.distinctVerbs.mean)} per-run=[${summary.distinctVerbs.perRun.join(", ")}] union=[${summary.distinctVerbs.union.join(", ")}]`,
  );
  lines.push(
    `burner feeds: plating=${summary.burnerFeeds.plating} module=${summary.burnerFeeds.module} carriage=${summary.burnerFeeds.carriage} total=${summary.burnerFeeds.total}`,
  );
  lines.push(
    `action labels: ${
      Object.keys(summary.actionClicks.labels).length === 0
        ? "none"
        : Object.entries(summary.actionClicks.labels)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([label, count]) => `${label} x${count}`)
            .join("; ")
    }`,
  );
  lines.push("");
  lines.push("per run:");
  lines.push(
    "  # | ending   | wp | jumps | ch | briefs | matched | other | hub | verbs | feeds(p/m/c) | hull/fuel",
  );
  for (const run of runs) {
    lines.push(
      `  ${String(run.index + 1).padStart(2)} | ${run.ending.padEnd(8)} | ${String(fmt(run.waypoint)).padStart(2)} | ${String(run.jumps).padStart(5)} | ${String(run.chaptersClosed).padStart(2)} | ${String(run.briefsShown).padStart(6)} | ${String(run.actionClicks.matched).padStart(7)} | ${String(run.actionClicks.other).padStart(5)} | ${String(run.actionClicks.noBrief).padStart(3)} | ${String(run.verbs.length).padStart(5)} | ${run.burnerFeeds.plating}/${run.burnerFeeds.module}/${run.burnerFeeds.carriage}         | ${fmt(run.final.hull)} / ${fmt(run.final.fuel)}`,
    );
  }
  const issues = runs.filter(
    (run) => run.friction.length > 0 || run.errors.page.length > 0 || run.error,
  );
  if (issues.length > 0) {
    lines.push("");
    lines.push("friction / errors:");
    for (const run of issues) {
      for (const item of run.friction) lines.push(`  run ${run.index + 1}: ${item}`);
      for (const item of run.errors.page) lines.push(`  run ${run.index + 1}: pageerror: ${item}`);
      if (run.error) lines.push(`  run ${run.index + 1}: error: ${run.error}`);
    }
  }
  const skipped = runs.flatMap((run) =>
    run.skippedBriefs.map(
      (brief) =>
        `run ${run.index + 1} @ ${brief.sector}: clue "${brief.clue}" (${brief.kicker}, step ${brief.step}) -> ${brief.tickets.join(", ")}`,
    ),
  );
  if (skipped.length > 0) {
    lines.push("");
    lines.push(`briefs with no enabled ticket: ${skipped.length}`);
    for (const item of skipped) lines.push(`  ${item}`);
  }
  lines.push("");
  lines.push(`json: ${outPath}`);
  console.log(lines.join("\n"));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  await mkdir(OUT_DIR, { recursive: true });
  const startedAt = new Date().toISOString();
  let server = null;
  let browser = null;
  try {
    server = await startDevServer();
    browser = await chromium.launch();
    const runs = Array.from({ length: opts.runs });
    let nextRun = 0;
    const worker = async () => {
      while (nextRun < opts.runs) {
        const index = nextRun++;
        runs[index] = await runOnce(browser, server.url, opts, index);
      }
    };
    await Promise.all(Array.from({ length: opts.concurrency }, () => worker()));
    const report = {
      meta: {
        command: `pnpm playtest --runs ${opts.runs} --seed ${opts.seed} --difficulty ${opts.difficulty} --burn-order ${opts.burnOrder} --concurrency ${opts.concurrency} --max-jumps ${opts.maxJumps}`,
        commit: git(["rev-parse", "HEAD"]),
        dirty: git(["status", "--porcelain"]).length > 0,
        node: process.version,
        browser: browser.version(),
        startedAt,
        durationMs: Date.now() - Date.parse(startedAt),
        server: "vite dev server (spawned by script, free port)",
        difficulty: opts.difficulty,
        difficultyLabel: DIFFICULTY_LABELS[opts.difficulty],
        burnOrder: opts.burnOrder,
        burnPreference: BURN_ORDERS[opts.burnOrder],
        runs: opts.runs,
        seed: opts.seed,
        concurrency: opts.concurrency,
        maxJumps: opts.maxJumps,
      },
      summary: summarize(runs),
      runs,
    };
    const outPath = join(OUT_DIR, `playtest-${opts.difficulty}-${opts.burnOrder}.json`);
    await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
    printSummary(report, outPath);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await stopDevServer(server.child);
  }
}

main().catch((error) => {
  console.error(`playtest failed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exitCode = 1;
});
