import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { DifficultyModule } from "../src/game/difficulty";
import { TEST_CONTENT } from "./helpers/content";
import { resolveBurnerOffers } from "../src/game/burner";
import { resolveForgeQuote, resolveSurveyQuote, resolveTravelQuote } from "../src/game/actionQuote";
import type { ActionQuote } from "../src/game/actionQuote";
import type { SaveState } from "../src/game/types";
import { createRender } from "../src/ui/render";
import type { ForgeQuotes } from "../src/ui/render";
import { contentRegistry } from "./helpers/contentRegistry";

const difficulty = { label: (id: string | undefined): string => `label:${id}` };
const GAME_CONFIG = TEST_CONTENT.config;
const YARD = contentRegistry().listYardItems();
const { appendLog, renderActionButtons, renderForge, renderVitals, renderWreck } =
  createRender(TEST_CONTENT);

const FIXTURE = `
  <span id="location-name"></span>
  <span id="location-type"></span>
  <span id="dim-type-codex"></span>
  <span id="stat-hull"></span>
  <span id="stat-fuel"></span>
  <span id="stat-energy"></span>
  <span id="stat-flux"></span>
  <span id="stat-rep"></span>
  <span id="stat-sector"></span>
  <span id="eq-engine"></span>
  <span id="eq-weapon"></span>
  <span id="eq-module"></span>
  <span id="eq-carriage"></span>
  <span id="eq-crew"></span>
  <button id="btn-explore"></button>
  <button id="btn-travel"></button>
  <div id="burner-offers" class="burner-offers" hidden><p id="burner-title" class="burner-title"></p><div class="burner-buttons"><button id="btn-burn-plating" class="btn-burner" type="button"></button><button id="btn-burn-module" class="btn-burner" type="button"></button><button id="btn-burn-carriage" class="btn-burner" type="button"></button></div></div>
  <button id="btn-forge-engine"></button>
  <button id="btn-forge-weapon"></button>
  <span id="lbl-forge"></span>
`;

function makeState(overrides: Partial<SaveState> = {}): SaveState {
  return {
    phase: "IDLE",
    jumpCount: 1,
    dimId: "hub",
    dimName: "Scrapyard Outpost",
    hull: 20,
    fuel: 10,
    flux: 100,
    rep: 0,
    energy: 2,
    engineTier: 0,
    weaponTier: 0,
    module: "None",
    carriage: "None",
    crew: "None",
    difficulty: "normal",
    ...overrides,
  } as SaveState;
}

function rulesFor(id: string | undefined) {
  return new DifficultyModule({
    presets: TEST_CONTENT.difficulties,
    config: GAME_CONFIG,
    baselineSectorPoolCounts: TEST_CONTENT.sectorPoolCounts,
  }).rules(id);
}

interface Quotes {
  travel: ActionQuote;
  survey: ActionQuote;
  burner: ReturnType<typeof resolveBurnerOffers>;
  forge: ForgeQuotes;
}

function quotesFor(
  s: SaveState,
  allowed: { explore: boolean; travel: boolean; forge: boolean } = {
    explore: true,
    travel: true,
    forge: true,
  },
): Quotes {
  const rules = rulesFor(s.difficulty);
  return {
    travel: resolveTravelQuote({ state: s, config: GAME_CONFIG, allowed: allowed.travel }),
    survey: resolveSurveyQuote({
      state: s,
      exploreCost: TEST_CONTENT.nodes[s.dimId]?.exploreCost ?? 1,
      allowed: allowed.explore,
    }),
    burner: resolveBurnerOffers({
      state: s,
      config: GAME_CONFIG,
      rules,
      yard: YARD,
    }),
    forge: {
      engine: resolveForgeQuote({
        tierKey: "engineTier",
        state: s,
        config: GAME_CONFIG,
        allowed: allowed.forge,
      }),
      weapon: resolveForgeQuote({
        tierKey: "weaponTier",
        state: s,
        config: GAME_CONFIG,
        allowed: allowed.forge,
      }),
    },
  };
}

function renderControls(s: SaveState, quotes: Quotes): void {
  renderVitals(s, quotes.travel, GAME_CONFIG.START_ENERGY + s.engineTier);
  renderActionButtons(s, {
    survey: quotes.survey,
    travel: quotes.travel,
    burner: quotes.burner,
  });
  renderForge(quotes.forge);
}

function buttons() {
  return {
    explore: document.getElementById("btn-explore")?.outerHTML,
    travel: document.getElementById("btn-travel")?.outerHTML,
    burnerOffers: document.getElementById("burner-offers")?.outerHTML,
    burnerTitle: document.getElementById("burner-title")?.outerHTML,
    burnPlating: document.getElementById("btn-burn-plating")?.outerHTML,
    burnModule: document.getElementById("btn-burn-module")?.outerHTML,
    burnCarriage: document.getElementById("btn-burn-carriage")?.outerHTML,
    forgeEngine: document.getElementById("btn-forge-engine")?.outerHTML,
    forgeWeapon: document.getElementById("btn-forge-weapon")?.outerHTML,
    forgeLabel: document.getElementById("lbl-forge")?.outerHTML,
  };
}

describe("appendLog", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="story-log"></div>';
  });

  it("formats encounter titles without interpreting untrusted HTML", () => {
    appendLog('<b>Market:</b> <img src=x onerror="alert(1)">');
    const log = document.getElementById("story-log");
    expect(log?.querySelector("b")?.textContent).toBe("Market:");
    expect(log?.querySelector("img")).toBeNull();
    expect(log?.textContent).toBe('Market: <img src=x onerror="alert(1)">');
  });
});

describe("renderVitals", () => {
  beforeEach(() => {
    document.body.innerHTML = '<span id="stat-hull"></span>';
  });

  it("renders hull as a percent of max hull, not raw points", () => {
    const base = makeState({ dimId: "hub", dimName: "Hub" });
    const travel = quotesFor(base).travel;
    renderVitals({ ...base, hull: 20 }, travel, 2);
    expect(document.getElementById("stat-hull")?.textContent).toBe("100%");
    renderVitals({ ...base, hull: 10 }, travel, 2);
    expect(document.getElementById("stat-hull")?.textContent).toBe("50%");
    renderVitals({ ...base, hull: 0 }, travel, 2);
    expect(document.getElementById("stat-hull")?.textContent).toBe("0%");
  });
});

/**
 * Golden DOM captured from the pre-quote renderer: the quote-driven controls
 * must produce byte-identical buttons, including text, disabled and display.
 */
const HIDDEN_PLATING =
  '<button id="btn-burn-plating" class="btn-burner" type="button" hidden=""></button>';
const HIDDEN_MODULE =
  '<button id="btn-burn-module" class="btn-burner" type="button" hidden=""></button>';
const HIDDEN_CARRIAGE =
  '<button id="btn-burn-carriage" class="btn-burner" type="button" hidden=""></button>';
const PLATING_TEXT = "Scrap Hull Plating (-10% Hull, +4 Fuel)";
const VISIBLE_PLATING = `<button id="btn-burn-plating" class="btn-burner" type="button">${PLATING_TEXT}</button>`;
const TITLE = "Out of fuel? Worry not: chop up your train and feed it to the Burner.";
const BURNER_HIDDEN = `<div id="burner-offers" class="burner-offers" hidden=""><p id="burner-title" class="burner-title">${TITLE}</p><div class="burner-buttons">${VISIBLE_PLATING}${HIDDEN_MODULE}${HIDDEN_CARRIAGE}</div></div>`;
const BURNER_SHOWN = `<div id="burner-offers" class="burner-offers"><p id="burner-title" class="burner-title">${TITLE}</p><div class="burner-buttons">${VISIBLE_PLATING}${HIDDEN_MODULE}${HIDDEN_CARRIAGE}</div></div>`;
const BURNER_EMPTY = `<div id="burner-offers" class="burner-offers" hidden=""><p id="burner-title" class="burner-title">${TITLE}</p><div class="burner-buttons">${HIDDEN_PLATING}${HIDDEN_MODULE}${HIDDEN_CARRIAGE}</div></div>`;
const BURNER_TITLE_HTML = `<p id="burner-title" class="burner-title">${TITLE}</p>`;

const GOLDEN = {
  "hub-rich": {
    explore: '<button id="btn-explore">Look around (-1 EN)</button>',
    travel: '<button id="btn-travel">Rift Jump (-3 Fuel)</button>',
    burnerOffers: BURNER_HIDDEN,
    burnerTitle: BURNER_TITLE_HTML,
    burnPlating: VISIBLE_PLATING,
    burnModule: HIDDEN_MODULE,
    burnCarriage: HIDDEN_CARRIAGE,
    forgeEngine:
      '<button id="btn-forge-engine" class="shop-entry"><span class="shop-head"><span class="shop-kind">Engine</span><span class="shop-status">Open</span></span><span class="shop-name">Improve Crucible Engine</span><span class="shop-fields"><span class="shop-field"><span class="shop-field-label">Cost</span><span class="shop-field-value">15 Flux</span></span><span class="shop-field"><span class="shop-field-label">Gain</span><span class="shop-field-value">+1 Max Energy</span></span></span><span class="shop-desc">More Energy per Realm. Every jump costs 2 more Fuel.</span></button>',
    forgeWeapon:
      '<button id="btn-forge-weapon" class="shop-entry"><span class="shop-head"><span class="shop-kind">Weapon</span><span class="shop-status">Open</span></span><span class="shop-name">Improve Weapon Tier</span><span class="shop-fields"><span class="shop-field"><span class="shop-field-label">Cost</span><span class="shop-field-value">15 Flux</span></span></span><span class="shop-desc">Better odds in every fight.</span></button>',
    forgeLabel: '<span id="lbl-forge">Train Improvements</span>',
  },
  "res-short": {
    explore: '<button id="btn-explore" disabled="">Survey Realm (-1 EN)</button>',
    travel: '<button id="btn-travel" disabled="">Rift Jump (-3 Fuel)</button>',
    burnerOffers: BURNER_SHOWN,
    burnerTitle: BURNER_TITLE_HTML,
    burnPlating: VISIBLE_PLATING,
    burnModule: HIDDEN_MODULE,
    burnCarriage: HIDDEN_CARRIAGE,
    forgeEngine:
      '<button id="btn-forge-engine" class="shop-entry"><span class="shop-head"><span class="shop-kind">Engine</span><span class="shop-status">Open</span></span><span class="shop-name">Improve Crucible Engine</span><span class="shop-fields"><span class="shop-field"><span class="shop-field-label">Cost</span><span class="shop-field-value">15 Flux</span></span><span class="shop-field"><span class="shop-field-label">Gain</span><span class="shop-field-value">+1 Max Energy</span></span></span><span class="shop-desc">More Energy per Realm. Every jump costs 2 more Fuel. Low Fuel: the next jump costs 5.</span></button>',
    forgeWeapon:
      '<button id="btn-forge-weapon" class="shop-entry"><span class="shop-head"><span class="shop-kind">Weapon</span><span class="shop-status">Open</span></span><span class="shop-name">Improve Weapon Tier</span><span class="shop-fields"><span class="shop-field"><span class="shop-field-label">Cost</span><span class="shop-field-value">15 Flux</span></span></span><span class="shop-desc">Better odds in every fight.</span></button>',
    forgeLabel: '<span id="lbl-forge">Train Improvements</span>',
  },
  "maze-blocked": {
    explore: '<button id="btn-explore" disabled="">Survey Realm (-1 EN)</button>',
    travel: '<button id="btn-travel" disabled="">Rift Jump (-9 Fuel)</button>',
    burnerOffers: BURNER_EMPTY,
    burnerTitle: BURNER_TITLE_HTML,
    burnPlating: HIDDEN_PLATING,
    burnModule: HIDDEN_MODULE,
    burnCarriage: HIDDEN_CARRIAGE,
    forgeEngine:
      '<button id="btn-forge-engine" disabled="" class="shop-entry"><span class="shop-head"><span class="shop-kind">Engine</span><span class="shop-status">Maxed</span></span><span class="shop-name">Improve Crucible Engine</span><span class="shop-desc">At the apex.</span></button>',
    forgeWeapon:
      '<button id="btn-forge-weapon" disabled="" class="shop-entry"><span class="shop-head"><span class="shop-kind">Weapon</span><span class="shop-status">Maxed</span></span><span class="shop-name">Improve Weapon Tier</span><span class="shop-desc">At the apex.</span></button>',
    forgeLabel: '<span id="lbl-forge">Train Improvements</span>',
  },
  "hunt-lowfuel": {
    explore: '<button id="btn-explore">Survey Realm (-1 EN)</button>',
    travel: '<button id="btn-travel">Rift Jump (-5 Fuel)</button>',
    burnerOffers: BURNER_HIDDEN,
    burnerTitle: BURNER_TITLE_HTML,
    burnPlating: VISIBLE_PLATING,
    burnModule: HIDDEN_MODULE,
    burnCarriage: HIDDEN_CARRIAGE,
    forgeEngine:
      '<button id="btn-forge-engine" class="shop-entry"><span class="shop-head"><span class="shop-kind">Engine</span><span class="shop-status">Open</span></span><span class="shop-name">Improve Crucible Engine</span><span class="shop-fields"><span class="shop-field"><span class="shop-field-label">Cost</span><span class="shop-field-value">30 Flux</span></span><span class="shop-field"><span class="shop-field-label">Gain</span><span class="shop-field-value">+1 Max Energy</span></span></span><span class="shop-desc">More Energy per Realm. Every jump costs 2 more Fuel. Low Fuel: the next jump costs 7.</span></button>',
    forgeWeapon:
      '<button id="btn-forge-weapon" class="shop-entry"><span class="shop-head"><span class="shop-kind">Weapon</span><span class="shop-status">Open</span></span><span class="shop-name">Improve Weapon Tier</span><span class="shop-fields"><span class="shop-field"><span class="shop-field-label">Cost</span><span class="shop-field-value">30 Flux</span></span></span><span class="shop-desc">Better odds in every fight.</span></button>',
    forgeLabel: '<span id="lbl-forge">Train Improvements</span>',
  },
};

describe("quote-driven controls", () => {
  it("renders the golden button DOM", () => {
    const cases = [
      {
        name: "hub-rich",
        s: makeState({ dimId: "hub", dimName: "Scrapyard Outpost" }),
        allowed: { explore: true, travel: true, forge: true },
      },
      {
        name: "res-short",
        s: makeState({ dimId: "res", dimName: "Supply Site", fuel: 1, energy: 0, hull: 20 }),
        allowed: { explore: true, travel: true, forge: true },
      },
      {
        name: "maze-blocked",
        s: makeState({
          dimId: "maze",
          dimName: "Ruins",
          fuel: 0,
          energy: 2,
          hull: 1,
          flux: 0,
          engineTier: 3,
          weaponTier: 3,
        }),
        allowed: { explore: false, travel: false, forge: false },
      },
      {
        name: "hunt-lowfuel",
        s: makeState({
          dimId: "hunt",
          dimName: "Wilds",
          fuel: 5,
          flux: 40,
          engineTier: 1,
          weaponTier: 1,
        }),
        allowed: { explore: true, travel: true, forge: true },
      },
    ] as const;
    for (const c of cases) {
      document.body.innerHTML = FIXTURE;
      renderControls(c.s, quotesFor(c.s, c.allowed));
      expect(buttons(), c.name).toEqual(GOLDEN[c.name]);
    }
  });

  it("property: a button is disabled exactly when its quote is unavailable", () => {
    const arb = fc.record({
      dimId: fc.constantFrom("hub", "hunt", "res", "maze"),
      hull: fc.integer({ min: 0, max: GAME_CONFIG.MAX_HULL }),
      fuel: fc.integer({ min: 0, max: 30 }),
      flux: fc.integer({ min: 0, max: 60 }),
      energy: fc.integer({ min: 0, max: 5 }),
      engineTier: fc.integer({ min: 0, max: GAME_CONFIG.MAX_TIER }),
      weaponTier: fc.integer({ min: 0, max: GAME_CONFIG.MAX_TIER }),
      module: fc.constantFrom("None", "Exoplating"),
      difficulty: fc.constantFrom("easy", "normal", "hard"),
      explore: fc.boolean(),
      travel: fc.boolean(),
      forge: fc.boolean(),
    });
    fc.assert(
      fc.property(arb, (v) => {
        const s = makeState({
          dimId: v.dimId,
          dimName: TEST_CONTENT.nodes[v.dimId]?.label ?? v.dimId,
          hull: v.hull,
          fuel: v.fuel,
          flux: v.flux,
          energy: v.energy,
          engineTier: v.engineTier,
          weaponTier: v.weaponTier,
          module: v.module,
          difficulty: v.difficulty,
        });
        document.body.innerHTML = FIXTURE;
        const quotes = quotesFor(s, { explore: v.explore, travel: v.travel, forge: v.forge });
        renderControls(s, quotes);

        const pairs: Array<[string, ActionQuote]> = [
          ["btn-explore", quotes.survey],
          ["btn-travel", quotes.travel],
          ["btn-forge-engine", quotes.forge.engine],
          ["btn-forge-weapon", quotes.forge.weapon],
        ];
        for (const [id, quote] of pairs) {
          const button = document.getElementById(id) as HTMLButtonElement;
          expect(button.disabled, id).toBe(!quote.available);
        }

        // Burner controls have no disabled state: each button shows exactly
        // when its offer exists, and the group only when Fuel is short.
        const burner = document.getElementById("burner-offers") as HTMLDivElement;
        const travelCost = quotes.travel.costs.find((cost) => cost.res === "fuel")?.amount ?? 0;
        expect(burner.hidden).toBe(!(quotes.burner.length > 0 && s.fuel < travelCost));
        for (const [id, kind] of [
          ["btn-burn-plating", "plating"],
          ["btn-burn-module", "module"],
          ["btn-burn-carriage", "carriage"],
        ] as const) {
          const button = document.getElementById(id) as HTMLButtonElement;
          expect(button.hidden, id).toBe(!quotes.burner.some((offer) => offer.kind === kind));
        }
      }),
      { seed: 20261214, numRuns: 150 },
    );
  });

  it("renders Burner part offers and hides plating when Hull is too low", () => {
    document.body.innerHTML = FIXTURE;
    const s = makeState({
      dimId: "res",
      dimName: "Supply Site",
      fuel: 1,
      energy: 0,
      hull: 10,
      module: "Exoplating",
      carriage: "Greenhouse",
    });
    renderControls(s, quotesFor(s));
    expect((document.getElementById("burner-offers") as HTMLDivElement).hidden).toBe(false);
    expect(document.getElementById("btn-burn-plating")?.outerHTML).toBe(VISIBLE_PLATING);
    expect(document.getElementById("btn-burn-module")?.outerHTML).toBe(
      '<button id="btn-burn-module" class="btn-burner" type="button">Burn Module: Exoplating (+8 Fuel)</button>',
    );
    expect(document.getElementById("btn-burn-carriage")?.outerHTML).toBe(
      '<button id="btn-burn-carriage" class="btn-burner" type="button">Burn Carriage: Greenhouse (+12 Fuel)</button>',
    );

    document.body.innerHTML = FIXTURE;
    const partOnly = makeState({ fuel: 0, energy: 0, hull: 1, module: "Exoplating" });
    renderControls(partOnly, quotesFor(partOnly));
    expect((document.getElementById("burner-offers") as HTMLDivElement).hidden).toBe(false);
    expect(document.getElementById("btn-burn-plating")?.outerHTML).toBe(HIDDEN_PLATING);
    expect(document.getElementById("btn-burn-module")?.outerHTML).toBe(
      '<button id="btn-burn-module" class="btn-burner" type="button">Burn Module: Exoplating (+8 Fuel)</button>',
    );
    expect(document.getElementById("btn-burn-carriage")?.outerHTML).toBe(HIDDEN_CARRIAGE);
  });
});

describe("renderWreck", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <p id="wreck-stamp" hidden>NEW BEST</p>
      <h1 id="wreck-title"></h1>
      <p id="wreck-cause"></p>
      <span id="wreck-waypoint"></span>
      <span id="wreck-build"></span>
      <span id="wreck-realm"></span>
      <span id="wreck-difficulty"></span>
      <span id="wreck-hull"></span>
      <span id="wreck-fuel"></span>
      <span id="wreck-flux"></span>
      <span id="wreck-rep"></span>
      <div id="wreck-best-row" hidden><span id="wreck-best"></span></div>
      <span id="wreck-voyages"></span>
      <button id="btn-new-voyage"></button>`;
  });

  it("summarizes the run and labels the restart", () => {
    renderWreck(
      {
        jumpCount: 12,
        dimName: "Wilds",
        difficulty: "hard",
        engineTier: 2,
        weaponTier: 1,
        module: "Astrolabe",
        carriage: "None",
        crew: "Orc Gunner",
        hull: 0,
        fuel: 5,
        flux: 40,
        rep: 3,
      } as unknown as SaveState,
      false,
      "TRAIN WRECKED.",
      { bestWaypoint: 12, voyages: 1, newBest: true },
      difficulty,
    );
    expect(document.getElementById("wreck-title")?.textContent).toBe("TRAIN WRECKED");
    expect(document.getElementById("wreck-waypoint")?.textContent).toBe("Waypoint 12");
    expect(document.getElementById("wreck-build")?.textContent).toContain("Astrolabe");
    expect(document.getElementById("wreck-build")?.textContent).not.toContain("None");
    // The dt carries the word Realm, so the wreck row shows the raw dimName only.
    expect(document.getElementById("wreck-realm")?.textContent).toBe("Wilds");
    expect(document.getElementById("wreck-difficulty")?.textContent).toBe("label:hard");
    expect(document.getElementById("wreck-hull")?.textContent).toBe("0%");
    expect(document.getElementById("wreck-fuel")?.textContent).toBe("5");
    expect(document.getElementById("wreck-flux")?.textContent).toBe("40");
    expect(document.getElementById("wreck-rep")?.textContent).toBe("3");
    expect(document.getElementById("wreck-voyages")?.textContent).toBe("1");
    // Best equals final (12): the Best row stays hidden; the NEW BEST stamp shows instead.
    expect(document.getElementById("wreck-best-row")?.hidden).toBe(true);
    expect(document.getElementById("wreck-stamp")?.hidden).toBe(false);
    expect(document.getElementById("btn-new-voyage")?.textContent).toBe("NEW VOYAGE");
  });

  it("marks a stranding", () => {
    renderWreck(
      {
        jumpCount: 3,
        engineTier: 0,
        weaponTier: 0,
        module: "None",
        carriage: "None",
        crew: "None",
        hull: 8,
        fuel: 0,
        flux: 0,
        rep: 0,
      } as unknown as SaveState,
      true,
      "STRANDED.",
      { bestWaypoint: 20, voyages: 4, newBest: false },
      difficulty,
    );
    expect(document.getElementById("wreck-title")?.textContent).toBe("STRANDED");
    // Hull is points (8 of 20 max); the wreck screen speaks percent.
    expect(document.getElementById("wreck-hull")?.textContent).toBe("40%");
    // Best (20) differs from final (3): the Best row shows; no new-best stamp.
    expect(document.getElementById("wreck-best-row")?.hidden).toBe(false);
    expect(document.getElementById("wreck-best")?.textContent).toBe("Waypoint 20");
    expect(document.getElementById("wreck-stamp")?.hidden).toBe(true);
    expect(document.getElementById("wreck-voyages")?.textContent).toBe("4");
  });
});
