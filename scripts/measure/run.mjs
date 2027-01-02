// Deterministic player-facing quality snapshot: JSON metrics + screenshots.
// Usage: pnpm measure --label <name>
import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { build, preview } from "vite";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_ROOT = join(ROOT, "artifacts", "measure");
const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};

function parseLabel(argv) {
  const index = argv.indexOf("--label");
  const label = index >= 0 ? argv[index + 1] : undefined;
  if (!label || !/^[a-zA-Z0-9._-]+$/.test(label)) {
    throw new Error("Usage: pnpm measure --label <name>");
  }
  return label;
}

function git(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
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

/** Collect layout, accessibility, motion, and comprehension proxies from the live page. */
function collectSnapshot() {
  const clean = (value) =>
    String(value ?? "")
      .replace(/\s+/g, " ")
      .trim();
  const visible = (node) => {
    if (!(node instanceof Element)) return false;
    if (node.closest("[hidden], [inert]")) return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const describe = (node) => ({
    tag: node.tagName.toLowerCase(),
    id: node.id,
    classes: clean(typeof node.className === "string" ? node.className : node.className?.baseVal),
    text: clean(node.textContent).slice(0, 60),
  });
  const accessibleName = (node) => {
    const aria = clean(node.getAttribute("aria-label"));
    if (aria) return aria;
    const labelledBy = node.getAttribute("aria-labelledby");
    if (labelledBy) {
      const refs = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ");
      const name = clean(refs);
      if (name) return name;
    }
    if (
      node instanceof HTMLInputElement ||
      node instanceof HTMLSelectElement ||
      node instanceof HTMLTextAreaElement
    ) {
      const labels = [...(node.labels ?? [])].map((label) => clean(label.textContent)).join(" ");
      if (labels) return labels;
    }
    if (node instanceof HTMLImageElement && clean(node.alt)) return clean(node.alt);
    const title = clean(node.getAttribute("title"));
    if (title) return title;
    return clean(node.textContent);
  };

  const interactive = [
    ...new Set(
      document.querySelectorAll(
        'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="switch"], [tabindex]:not([tabindex="-1"])',
      ),
    ),
  ].filter(visible);
  const unnamedControls = interactive.filter((node) => !accessibleName(node)).map(describe);

  const targetRect = (node) => {
    if (
      node instanceof HTMLInputElement &&
      (node.type === "radio" || node.type === "checkbox") &&
      node.closest("label")
    ) {
      return node.closest("label").getBoundingClientRect();
    }
    return node.getBoundingClientRect();
  };
  const smallTargets = interactive
    .map((node) => {
      const rect = targetRect(node);
      return {
        ...describe(node),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    })
    .filter((entry) => entry.width < 24 || entry.height < 24);

  const clippedHorizontally = (node) => {
    const rect = node.getBoundingClientRect();
    let ancestor = node.parentElement;
    let clipsAncestor = false;
    while (ancestor) {
      const style = getComputedStyle(ancestor);
      if (style.overflowX === "auto" || style.overflowX === "scroll") return false;
      if (style.overflowX === "hidden" || style.overflowX === "clip") {
        const box = ancestor.getBoundingClientRect();
        if (rect.left < box.left - 0.5 || rect.right > box.right + 0.5) clipsAncestor = true;
      }
      ancestor = ancestor.parentElement;
    }
    return clipsAncestor || rect.left < -0.5 || rect.right > window.innerWidth + 0.5;
  };
  const clippedControls = interactive.filter(clippedHorizontally).map(describe);

  const leafText = [
    ...document.querySelectorAll(
      "p, span, label, dt, dd, h1, h2, h3, h4, button, .action-name, .shop-name",
    ),
  ].filter(
    (node) =>
      visible(node) &&
      node.childElementCount === 0 &&
      clean(node.textContent).length > 0 &&
      !["inline", "contents"].includes(getComputedStyle(node).display),
  );
  const clippedLabels = leafText
    .filter((node) => {
      if (node.closest(".visually-hidden")) return false;
      const style = getComputedStyle(node);
      if (style.textOverflow === "ellipsis") return false;
      const clipsX = ["hidden", "clip", "auto", "scroll"].includes(style.overflowX);
      const clipsY = ["hidden", "clip", "auto", "scroll"].includes(style.overflowY);
      return (
        (clipsX && node.scrollWidth > node.clientWidth + 1) ||
        (clipsY && node.scrollHeight > node.clientHeight + 1)
      );
    })
    .map(describe);

  const runningAnimations = [...document.querySelectorAll("*")]
    .filter((node) => {
      if (!visible(node)) return false;
      const style = getComputedStyle(node);
      if (style.animationName === "none") return false;
      return style.animationDuration.split(",").some((duration) => parseFloat(duration) > 0.001);
    })
    .map((node) => {
      const style = getComputedStyle(node);
      return { ...describe(node), animation: style.animationName };
    });

  const smoothScroll = [...document.querySelectorAll("*")]
    .filter((node) => {
      const behavior = getComputedStyle(node).scrollBehavior;
      return behavior === "smooth" || behavior === "smooth ";
    })
    .map((node) => ({ ...describe(node), scrollBehavior: getComputedStyle(node).scrollBehavior }));

  const keys = [
    "btn-ignite",
    "btn-new-game",
    "btn-tutorial",
    "btn-depart",
    "btn-explore",
    "btn-travel",
    "btn-burn-plating",
    "btn-new-voyage",
  ];
  const controlBox = (node) => {
    const rect = node.getBoundingClientRect();
    return {
      disabled: node instanceof HTMLButtonElement ? node.disabled : false,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      inViewport:
        rect.top >= 0 &&
        rect.left >= 0 &&
        rect.bottom <= window.innerHeight &&
        rect.right <= window.innerWidth,
    };
  };
  const primaryControls = {};
  for (const id of keys) {
    const node = document.getElementById(id);
    if (!node || !visible(node)) continue;
    primaryControls[id] = controlBox(node);
  }
  const outfitButtons = [...document.querySelectorAll("#outfit-dialog button")].filter(visible);
  outfitButtons.forEach((node, index) => {
    primaryControls[node.id || `outfit-dialog-button-${index}`] = controlBox(node);
  });

  const tickets = [...document.querySelectorAll("#encounter-choices button.action-ticket")].filter(
    visible,
  );
  const actionTickets = {
    count: tickets.length,
    enabled: tickets.filter((node) => !(node instanceof HTMLButtonElement) || !node.disabled)
      .length,
    withCost: tickets.filter((node) => node.querySelector(".action-chip-cost")).length,
    withGain: tickets.filter((node) => node.querySelector(".action-chip-gain")).length,
    withOdds: tickets.filter((node) => node.querySelector(".action-odds")).length,
    withFail: tickets.filter((node) => node.querySelector(".action-chip-fail")).length,
    withRequirement: tickets.filter((node) => node.querySelector(".action-chip-req")).length,
    missingName: tickets.filter((node) => !clean(node.querySelector(".action-name")?.textContent))
      .length,
  };

  const inspectCells = [...document.querySelectorAll("[data-inspect]")]
    .filter(visible)
    .map((node) => node.getAttribute("data-inspect") ?? "");

  const active = document.activeElement;
  const activeStyle = active instanceof Element ? getComputedStyle(active) : null;
  const activeLabel = active instanceof HTMLElement ? (active.closest("label") ?? null) : null;
  const labelStyle = activeLabel ? getComputedStyle(activeLabel) : null;
  const hasOutline = (style) =>
    style !== null && style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;

  return {
    title: document.title,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    activeElement: active instanceof Element ? describe(active) : null,
    activeFocusRing: {
      onElement: hasOutline(activeStyle),
      onLabel: hasOutline(labelStyle),
    },
    interactiveCount: interactive.length,
    activeTab: document.querySelector(".nav-tab.active")?.id ?? null,
    activeTabAria: document.querySelector('.nav-tab[aria-current="true"]')?.id ?? null,
    unnamedControls,
    smallTargets,
    clippedControls,
    clippedLabels,
    runningAnimations,
    smoothScroll,
    primaryControls,
    actionTickets,
    inspectCells,
    overflow: {
      docX: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      bodyX: Math.max(0, document.body.scrollWidth - window.innerWidth),
    },
  };
}

function makeSeedScript() {
  let state = 0x9e3779b9;
  Math.random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

async function openPage(browser, baseUrl, viewport, reducedMotion) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
  });
  await context.addInitScript(makeSeedScript);
  const page = await context.newPage();
  const errors = { console: [], page: [], request: [] };
  page.on("console", (message) => {
    if (message.type() === "error") errors.console.push(message.text());
  });
  page.on("pageerror", (error) => errors.page.push(String(error)));
  page.on("requestfailed", (request) => {
    const failure = request.failure();
    if (failure?.errorText === "net::ERR_ABORTED") return;
    errors.request.push(`${request.method()} ${request.url()} ${failure?.errorText ?? ""}`.trim());
  });
  await page.goto(`${baseUrl}?debug`, { waitUntil: "load" });
  await page.locator("#btn-new-game").waitFor({ state: "visible" });
  await page.waitForTimeout(150);
  return { context, page, errors };
}

async function capture(page, shotsDir, name) {
  await page.waitForTimeout(120);
  const metrics = await page.evaluate(collectSnapshot);
  await page.screenshot({
    path: join(shotsDir, `${name}.png`),
    animations: "disabled",
  });
  return metrics;
}

async function captureScenario(browser, baseUrl, shotsDir, name, viewport, reducedMotion, flow) {
  const { context, page, errors } = await openPage(browser, baseUrl, viewport, reducedMotion);
  const scenario = {
    viewport,
    reducedMotion,
    states: {},
    flows: {},
    errors,
  };
  try {
    await flow(page, scenario, shotsDir, errors);
  } finally {
    await context.close();
  }
  return scenario;
}

async function startVoyage(page) {
  await page.locator("#btn-new-game").click();
  await page.locator("#departure-screen").waitFor({ state: "visible" });
  await page.locator("#btn-depart").click();
  await page.locator("#game-container").waitFor({ state: "visible" });
  await page.locator("#btn-explore").waitFor({ state: "visible" });
  await page.waitForTimeout(250);
}

async function openMeasureCutscene(page) {
  await page.evaluate(() => {
    const app = window.__rift;
    app.cutscene.playStory(
      {
        pluginId: "measure",
        storyId: "measure",
        title: "The Lantern",
        node: {
          id: "signal",
          actor: "Rail Signal",
          verb: "calls",
          target: "the locomotive",
          outcome: "the Conductor chooses",
          text: "A lantern flickers beyond the fog.",
          choices: [
            { id: "answer", label: "Answer", next: null },
            { id: "pass", label: "Pass", next: null },
          ],
        },
      },
      () => {},
    );
  });
  await page.locator("#cutscene-overlay").waitFor({ state: "visible" });
}

async function inspectCoverage(page) {
  const keys = await page.locator("[data-inspect]").evaluateAll((nodes) =>
    nodes
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      })
      .map((node) => node.getAttribute("data-inspect") ?? ""),
  );
  const missing = [];
  for (const key of keys) {
    const before = await page.locator("#story-log > div").count();
    await page.locator(`[data-inspect="${key}"]`).first().click({ force: true });
    await page.waitForTimeout(30);
    const entries = await page.locator("#story-log > div").allTextContents();
    const added = entries.slice(before);
    if (!added.some((text) => text.includes("[INTEL]"))) missing.push(key);
  }
  return { cells: keys.length, missing };
}

async function showPane(page, tabId) {
  await page.locator(`#${tabId}`).click();
  await page.waitForTimeout(700);
}

async function main() {
  const label = parseLabel(process.argv.slice(2));
  const outDir = join(OUT_ROOT, label);
  const shotsDir = join(outDir, "shots");
  await rm(outDir, { recursive: true, force: true });
  await mkdir(shotsDir, { recursive: true });

  const port = await freePort();
  await build({ root: ROOT, logLevel: "error" });
  const server = await preview({
    root: ROOT,
    logLevel: "error",
    preview: { host: "127.0.0.1", port, strictPort: true },
  });
  const baseUrl = server.resolvedUrls?.local?.[0] ?? `http://127.0.0.1:${port}/`;
  const browser = await chromium.launch();
  try {
    const desktop = await captureScenario(
      browser,
      baseUrl,
      shotsDir,
      "desktop",
      VIEWPORTS.desktop,
      false,
      async (page, scenario, shots) => {
        scenario.states.title = await capture(page, shots, "desktop-title");
        await page.locator("#btn-new-game").click();
        await page.locator("#departure-screen").waitFor({ state: "visible" });
        scenario.states["departure-difficulty"] = await capture(
          page,
          shots,
          "desktop-departure-difficulty",
        );
        await page.locator("#plugin-crates .crate").first().click();
        await page.locator("#scanner-body .scanner__facts").waitFor({ state: "visible" });
        scenario.states["departure-cargo"] = await capture(page, shots, "desktop-departure-cargo");
        await page.locator("#btn-depart").click();
        await page.locator("#game-container").waitFor({ state: "visible" });
        await page.locator("#btn-explore").waitFor({ state: "visible" });
        await page.waitForTimeout(250);
        scenario.states["bridge-idle"] = await capture(page, shots, "desktop-bridge-idle");
        await openMeasureCutscene(page);
        scenario.states.cutscene = await capture(page, shots, "desktop-cutscene");
        await page.evaluate(() => {
          const app = window.__rift;
          if (app.cutscene.activeCutscene) app.cutscene.advance(0);
        });
        scenario.flows.inspect = await inspectCoverage(page);
        scenario.states["bridge-idle-after-inspect"] = await page.evaluate(collectSnapshot);
        await page.locator("#btn-explore").click();
        await page
          .locator("#encounter-choices button.action-ticket")
          .first()
          .waitFor({ state: "visible" });
        scenario.states.encounter = await capture(page, shots, "desktop-encounter");
        await page.locator('#encounter-choices button[data-act-id="hub_mission"]').click();
        await page.locator("#encounter-choices .shop-entry").first().waitFor({ state: "visible" });
        scenario.states["mission-board"] = await capture(page, shots, "desktop-mission-board");
        await showPane(page, "tab-settings");
        scenario.states.settings = await capture(page, shots, "desktop-settings");
        await showPane(page, "tab-sensors");
        scenario.states.sensors = await capture(page, shots, "desktop-sensors");
        await showPane(page, "tab-forge");
        scenario.states.forge = await capture(page, shots, "desktop-forge");
        await showPane(page, "tab-library");
        scenario.states.library = await capture(page, shots, "desktop-library");
      },
    );

    const mobile = await captureScenario(
      browser,
      baseUrl,
      shotsDir,
      "mobile",
      VIEWPORTS.mobile,
      false,
      async (page, scenario, shots) => {
        scenario.states.title = await capture(page, shots, "mobile-title");
        await page.locator("#btn-new-game").click();
        await page.locator("#departure-screen").waitFor({ state: "visible" });
        scenario.states["departure-difficulty"] = await capture(
          page,
          shots,
          "mobile-departure-difficulty",
        );
        await page.locator("#btn-pane-cargo").click();
        await page.locator("#pane-cargo").waitFor({ state: "visible" });
        await page.locator("#plugin-crates .crate").first().click();
        await page.locator("#scanner-body .scanner__facts").waitFor({ state: "visible" });
        scenario.states["departure-cargo"] = await capture(page, shots, "mobile-departure-cargo");
        await page.locator("#btn-depart").click();
        await page.locator("#game-container").waitFor({ state: "visible" });
        await page.locator("#btn-explore").waitFor({ state: "visible" });
        await page.waitForTimeout(250);
        scenario.states["bridge-idle"] = await capture(page, shots, "mobile-bridge-idle");
        await openMeasureCutscene(page);
        scenario.states.cutscene = await capture(page, shots, "mobile-cutscene");
        await page.evaluate(() => {
          const app = window.__rift;
          if (app.cutscene.activeCutscene) app.cutscene.advance(0);
        });
        await page.locator("#btn-explore").click();
        await page
          .locator("#encounter-choices button.action-ticket")
          .first()
          .waitFor({ state: "visible" });
        scenario.states.encounter = await capture(page, shots, "mobile-encounter");
        await showPane(page, "tab-settings");
        scenario.states.settings = await capture(page, shots, "mobile-settings");
        await showPane(page, "tab-sensors");
        scenario.states.sensors = await capture(page, shots, "mobile-sensors");
        await showPane(page, "tab-library");
        scenario.states.library = await capture(page, shots, "mobile-library");
      },
    );

    const reduced = await captureScenario(
      browser,
      baseUrl,
      shotsDir,
      "reduced-motion",
      VIEWPORTS.desktop,
      true,
      async (page, scenario, shots) => {
        scenario.states.title = await capture(page, shots, "reduced-title");
        await startVoyage(page);
        scenario.states["bridge-idle"] = await capture(page, shots, "reduced-bridge-idle");
        await openMeasureCutscene(page);
        scenario.states.cutscene = await capture(page, shots, "reduced-cutscene");
        await page.evaluate(() => {
          const app = window.__rift;
          if (app.cutscene.activeCutscene) app.cutscene.advance(0);
        });
        // Count scroll events during a tab switch: one event = instant, many = animated.
        await page.evaluate(() => {
          const container = document.getElementById("snap-slider");
          if (!container) return;
          const state = { events: 0, samples: [] };
          window.__measureScroll = state;
          container.addEventListener("scroll", () => {
            state.events += 1;
            state.samples.push(Math.round(container.scrollLeft));
          });
        });
        await page.locator("#tab-forge").click();
        await page.waitForTimeout(700);
        scenario.flows.paneSwitch = await page.evaluate(() => window.__measureScroll ?? null);
        scenario.states.forge = await capture(page, shots, "reduced-forge");
        await showPane(page, "tab-settings");
        scenario.states.settings = await capture(page, shots, "reduced-settings");
      },
    );

    const report = {
      meta: {
        label,
        commit: git(["rev-parse", "HEAD"]),
        dirty: git(["status", "--porcelain"]).length > 0,
        browser: browser.version(),
        node: process.version,
      },
      scenarios: { desktop, mobile, "reduced-motion": reduced },
    };
    await writeFile(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`measure: wrote ${join("artifacts", "measure", label, "report.json")}`);
    console.log(`measure: screenshots in ${shotsDir}`);
  } finally {
    await browser.close();
    await new Promise((resolveClose) => server.httpServer.close(resolveClose));
  }
}

await main();
