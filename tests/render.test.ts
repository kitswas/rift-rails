import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import { DifficultyModule } from "../src/game/difficulty";
import { TEST_CONTENT } from "./helpers/content";
import { resolveBurnerOffers } from "../src/game/outfitting";
import { BASE_CARRIAGE_NAME } from "../src/game/outfitting";
import { resolveForgeQuote, resolveSurveyQuote, resolveTravelQuote } from "../src/game/actionQuote";
import type { ActionQuote } from "../src/game/actionQuote";
import type { SaveState } from "../src/game/types";
import { createRender } from "../src/ui/render";
import type { ForgeQuotes } from "../src/ui/render";
import { contentRegistry } from "./helpers/contentRegistry";

const difficulty = { label: (id: string | undefined): string => `label:${id}` };
const GAME_CONFIG = TEST_CONTENT.config;
const YARD = contentRegistry().listYardItems();
const { appendLog, renderActionButtons, renderBrief, renderForge, renderVitals, renderWreck } =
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
  <span id="equip-module"></span>
  <span id="equip-carriage"></span>
  <button id="btn-explore"></button>
  <button id="btn-travel"></button>
  <div id="burner-offers" class="burner-offers" hidden><p id="burner-title" class="burner-title"></p><div class="burner-buttons"></div></div>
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
    modules: [],
    carriages: [BASE_CARRIAGE_NAME],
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
  const list = Array.from(
    document.querySelectorAll<HTMLButtonElement>("#burner-offers .burner-buttons button"),
  );
  return {
    explore: document.getElementById("btn-explore")?.outerHTML,
    travel: document.getElementById("btn-travel")?.outerHTML,
    burnerHidden: document.getElementById("burner-offers")?.hidden,
    burnerTitle: document.getElementById("burner-title")?.textContent,
    burnButtons: list.map((button) => ({
      kind: button.dataset.burnKind,
      item: button.dataset.burnItem,
      id: button.id,
      text: button.textContent,
      className: button.className,
    })),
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
    document.body.innerHTML = FIXTURE;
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

  it("renders installed modules and carriages with their capacities", () => {
    const state = makeState({
      modules: ["Exoplating", "Dimensional Map"],
      carriages: [BASE_CARRIAGE_NAME, "Greenhouse"],
      engineTier: 1,
    });
    renderVitals(state, quotesFor(state).travel, 2);
    expect(document.getElementById("equip-module")?.textContent).toBe(
      "Exoplating, Dimensional Map (2/2)",
    );
    expect(document.getElementById("equip-carriage")?.textContent).toBe(
      "Conductor's Carriage, Greenhouse (2/2)",
    );

    const upgraded = makeState({
      modules: ["Astrolabe"],
      carriages: [BASE_CARRIAGE_NAME, "Cargo Carrier"],
      engineTier: 2,
    });
    renderVitals(upgraded, quotesFor(upgraded).travel, 2);
    expect(document.getElementById("equip-module")?.textContent).toBe("Astrolabe (1/4)");
    expect(document.getElementById("equip-carriage")?.textContent).toBe(
      "Conductor's Carriage, Cargo Carrier (2/3)",
    );
  });

  it("renders an empty module list and the base carriage capacity", () => {
    const state = makeState();
    renderVitals(state, quotesFor(state).travel, 2);
    expect(document.getElementById("equip-module")?.textContent).toBe("None (0/1)");
    expect(document.getElementById("equip-carriage")?.textContent).toBe(
      "Conductor's Carriage (1/1)",
    );
  });
});

describe("quote-driven controls", () => {
  const PLATING_TEXT = "Scrap Hull Plating (-10% Hull, +4 Fuel)";
  const TITLE = "Out of fuel? Worry not: chop up your train and feed it to the Burner.";

  it("renders explore, travel, Burner and forge controls from quotes", () => {
    document.body.innerHTML = FIXTURE;
    const rich = makeState({ dimId: "hub", dimName: "Scrapyard Outpost" });
    renderControls(rich, quotesFor(rich));
    expect(buttons()).toMatchObject({
      explore: '<button id="btn-explore">Look around (-1 EN)</button>',
      travel: '<button id="btn-travel">Rift Jump (-3 Fuel)</button>',
      burnerHidden: true,
      burnerTitle: TITLE,
      burnButtons: [
        {
          kind: "plating",
          item: "",
          id: "btn-burn-plating",
          text: PLATING_TEXT,
          className: "btn-burner",
        },
      ],
      forgeLabel: '<span id="lbl-forge">Train Improvements</span>',
    });
    expect(document.getElementById("btn-forge-engine")?.textContent).toContain(
      "Improve Crucible Engine",
    );
    expect(document.getElementById("btn-forge-engine")?.textContent).toContain("15 Flux");

    document.body.innerHTML = FIXTURE;
    const short = makeState({ dimId: "res", dimName: "Supply Site", fuel: 1, energy: 0 });
    renderControls(short, quotesFor(short));
    expect(buttons()).toMatchObject({
      explore: '<button id="btn-explore" disabled="">Survey Realm (-1 EN)</button>',
      travel: '<button id="btn-travel" disabled="">Rift Jump (-3 Fuel)</button>',
      burnerHidden: false,
      burnButtons: [{ kind: "plating", item: "", id: "btn-burn-plating", text: PLATING_TEXT }],
    });

    document.body.innerHTML = FIXTURE;
    const blocked = makeState({
      dimId: "maze",
      dimName: "Ruins",
      fuel: 0,
      energy: 2,
      hull: 1,
      flux: 0,
      engineTier: 3,
      weaponTier: 3,
    });
    renderControls(blocked, quotesFor(blocked, { explore: false, travel: false, forge: false }));
    expect(buttons()).toMatchObject({
      burnerHidden: true,
      burnButtons: [],
      forgeLabel: '<span id="lbl-forge">Train Improvements</span>',
    });
    expect(document.getElementById("btn-forge-engine")?.textContent).toContain("Maxed");
    expect(document.getElementById("btn-forge-weapon")?.textContent).toContain("Maxed");
  });

  it("property: renders exactly the offered Burner buttons and availability", () => {
    const arb = fc.record({
      dimId: fc.constantFrom("hub", "hunt", "res", "maze"),
      hull: fc.integer({ min: 0, max: GAME_CONFIG.MAX_HULL }),
      fuel: fc.integer({ min: 0, max: 30 }),
      flux: fc.integer({ min: 0, max: 60 }),
      energy: fc.integer({ min: 0, max: 5 }),
      engineTier: fc.integer({ min: 0, max: GAME_CONFIG.MAX_TIER }),
      weaponTier: fc.integer({ min: 0, max: GAME_CONFIG.MAX_TIER }),
      modules: fc.constantFrom([], ["Exoplating"]),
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
          modules: [...v.modules],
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

        const burner = document.getElementById("burner-offers") as HTMLDivElement;
        const travelCost = quotes.travel.costs.find((cost) => cost.res === "fuel")?.amount ?? 0;
        expect(burner.hidden).toBe(!(quotes.burner.length > 0 && s.fuel < travelCost));
        const rendered = Array.from(
          burner.querySelectorAll<HTMLButtonElement>(".burner-buttons button"),
        );
        expect(rendered).toHaveLength(quotes.burner.length);
        quotes.burner.forEach((offer, index) => {
          const button = rendered[index]!;
          expect(button.dataset.burnKind).toBe(offer.kind);
          expect(button.dataset.burnItem).toBe(offer.itemName ?? "");
          expect(button.className).toBe("btn-burner");
          expect(button.id).toBe(offer.kind === "plating" ? "btn-burn-plating" : "");
        });
      }),
      { seed: 20261214, numRuns: 150 },
    );
  });

  it("renders every installed module and burnable carriage offer", () => {
    document.body.innerHTML = FIXTURE;
    const s = makeState({
      dimId: "res",
      dimName: "Supply Site",
      fuel: 1,
      energy: 0,
      hull: 10,
      modules: ["Exoplating", "Astrolabe"],
      carriages: [BASE_CARRIAGE_NAME, "Greenhouse"],
    });
    renderControls(s, quotesFor(s));
    const { burnButtons, burnerHidden } = buttons();
    expect(burnerHidden).toBe(false);
    expect(burnButtons).toEqual([
      {
        kind: "plating",
        item: "",
        id: "btn-burn-plating",
        text: "Scrap Hull Plating (-10% Hull, +4 Fuel)",
        className: "btn-burner",
      },
      {
        kind: "module",
        item: "Exoplating",
        id: "",
        text: "Burn Module: Exoplating (+8 Fuel)",
        className: "btn-burner",
      },
      {
        kind: "module",
        item: "Astrolabe",
        id: "",
        text: "Burn Module: Astrolabe (+4 Fuel)",
        className: "btn-burner",
      },
      {
        kind: "carriage",
        item: "Greenhouse",
        id: "",
        text: "Burn Carriage: Greenhouse (+12 Fuel)",
        className: "btn-burner",
      },
    ]);

    document.body.innerHTML = FIXTURE;
    const partOnly = makeState({
      fuel: 0,
      energy: 0,
      hull: 1,
      modules: ["Exoplating"],
      carriages: [BASE_CARRIAGE_NAME],
    });
    renderControls(partOnly, quotesFor(partOnly));
    expect(buttons().burnButtons).toEqual([
      {
        kind: "module",
        item: "Exoplating",
        id: "",
        text: "Burn Module: Exoplating (+8 Fuel)",
        className: "btn-burner",
      },
    ]);
  });
});

describe("renderBrief", () => {
  function briefState(trait: string): SaveState {
    return makeState({
      dimId: "maze",
      dimName: "Ruins",
      isSurveyed: true,
      tutorialInProgress: false,
      realmRequest: {
        nodeId: "maze",
        problemTag: "ruins",
        constraintTag: trait,
        trait,
        targetActionId: "plugin:salvage",
        direct: true,
        status: "open",
        step: 1,
        actorKey: null,
        targetKey: null,
        templateKey: null,
      },
    });
  }

  it("keeps base traits glyph-only and labels unknown plugin traits visibly", () => {
    document.body.innerHTML = '<div id="brief-slot"></div>';
    renderBrief(briefState("iron"));
    expect(document.querySelector("#brief-slot .trait-glyph")?.textContent).toBe("▣");
    expect(document.querySelector("#brief-slot .trait-glyph")?.getAttribute("aria-label")).toBe(
      "Clue: iron",
    );
    expect(document.querySelector("#brief-slot .trait-name")).toBeNull();

    renderBrief(briefState("Salvage Melt"));
    const firstGlyph = document.querySelector("#brief-slot .trait-glyph")?.textContent;
    expect(firstGlyph).toBe("◆");
    expect(document.querySelector("#brief-slot .trait-name")?.textContent).toBe("Salvage Melt");
    expect(document.querySelector("#brief-slot .trait-glyph")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(
      document.querySelector("#brief-slot .trait-glyph")?.getAttribute("aria-label"),
    ).toBeNull();

    renderBrief(briefState("Glass Weave"));
    expect(document.querySelector("#brief-slot .trait-glyph")?.textContent).toBe("◆");
    const secondLabel = document.querySelector("#brief-slot .trait-name")?.textContent;
    expect(secondLabel).toBe("Glass Weave");
    expect(secondLabel).not.toBe("Salvage Melt");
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

  it("summarizes the run including every module and carriage", () => {
    renderWreck(
      {
        jumpCount: 12,
        dimName: "Wilds",
        difficulty: "hard",
        engineTier: 2,
        weaponTier: 1,
        modules: ["Astrolabe", "Exoplating"],
        carriages: [BASE_CARRIAGE_NAME, "Greenhouse"],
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
    expect(document.getElementById("wreck-build")?.textContent).toContain("Exoplating");
    expect(document.getElementById("wreck-build")?.textContent).toContain("Conductor's Carriage");
    expect(document.getElementById("wreck-build")?.textContent).toContain("Greenhouse");
    expect(document.getElementById("wreck-build")?.textContent).not.toContain("None");
    expect(document.getElementById("wreck-realm")?.textContent).toBe("Wilds");
    expect(document.getElementById("wreck-difficulty")?.textContent).toBe("label:hard");
    expect(document.getElementById("wreck-hull")?.textContent).toBe("0%");
    expect(document.getElementById("wreck-fuel")?.textContent).toBe("5");
    expect(document.getElementById("wreck-flux")?.textContent).toBe("40");
    expect(document.getElementById("wreck-rep")?.textContent).toBe("3");
    expect(document.getElementById("wreck-voyages")?.textContent).toBe("1");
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
        modules: [],
        carriages: [],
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
    expect(document.getElementById("wreck-build")?.textContent).not.toContain("None");
    expect(document.getElementById("wreck-hull")?.textContent).toBe("40%");
    expect(document.getElementById("wreck-best-row")?.hidden).toBe(false);
    expect(document.getElementById("wreck-best")?.textContent).toBe("Waypoint 20");
    expect(document.getElementById("wreck-stamp")?.hidden).toBe(true);
    expect(document.getElementById("wreck-voyages")?.textContent).toBe("4");
  });
});
