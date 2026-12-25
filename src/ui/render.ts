// Pure state→DOM render functions. No voyage/game logic here; main.ts owns state.
import type { BurnerOffer } from "../game/outfitting";
import { maxCarriages, moduleCapacity } from "../game/outfitting";
import type { DifficultyModule } from "../game/difficulty";
import type { ActionQuote } from "../game/actionQuote";
import type { DeepReadonly, GameData, SaveState } from "../game/types";
import { hullPercent } from "../game/voyage";
import { MAX_LOG_ENTRIES } from "../game/policy";
import { isKnownTrait, traitGlyph, traitLabel } from "../game/requests";
import type { JournalPage } from "../game/requests";
import { renderShopEntry } from "./shopEntry";

/** Content slices the renderer reads; main.ts passes them from the content graph. */
export type RenderContent = DeepReadonly<Pick<GameData, "dom" | "text" | "config" | "yard">>;

export interface RenderDeps {
  getNode?: (id: string) => { label?: string; exploreCost?: number; isHub?: boolean } | undefined;
}

/** Cross-voyage wreck records, supplied by main.ts showWreck. */
export interface WreckRecords {
  bestWaypoint: number;
  voyages: number;
  newBest: boolean;
}

export interface ActionButtonQuotes {
  survey: ActionQuote;
  travel: ActionQuote;
  burner: readonly BurnerOffer[];
}

export interface ForgeQuotes {
  engine: ActionQuote;
  weapon: ActionQuote;
}

export interface RenderModule {
  renderWreck(
    s: SaveState,
    stranded: boolean,
    cause: string,
    records: WreckRecords,
    difficulty: Pick<DifficultyModule, "label">,
  ): void;
  renderJournal(
    page: JournalPage | null,
    pageIndex: number,
    totalPages: number,
    difficulty: Pick<DifficultyModule, "label">,
  ): void;
  renderBrief(s: SaveState, deps?: RenderDeps): void;
  renderVitals(s: SaveState, travel: ActionQuote, maxEnergy: number, deps?: RenderDeps): void;
  renderActionButtons(s: SaveState, quotes: ActionButtonQuotes, deps?: RenderDeps): void;
  renderForge(quotes: ForgeQuotes): void;
  appendLog(message: string, styleClass?: string): void;
}

/** Binds the renderer to one content graph; nothing is captured at module scope. */
export function createRender(content: RenderContent): RenderModule {
  const ids = content.dom.ids;
  const cls = content.dom.classes;
  const text = content.text;
  const config = content.config;
  const yardItems = Object.values(content.yard);
  const lookup = (name: string) => yardItems.find((item) => item.name === name);

  /** One resolved number from a quote; a missing field is a producer bug. */
  function costOf(quote: ActionQuote, res: "fuel" | "energy" | "hull" | "flux"): number {
    const cost = quote.costs.find((entry) => entry.res === res);
    if (!cost) throw new Error(`quote ${quote.id} has no ${res} cost`);
    return cost.amount;
  }

  function el(key: string): HTMLElement | null {
    const id = ids[key];
    return id ? document.getElementById(id) : null;
  }

  /**
   * One panel shell, two modes. #wreck-screen's data-mode is the single mode
   * truth: role, modal, kicker, and which ledger/close nodes show all derive
   * from it here. Wreck keeps its terminal alertdialog; chapter is a dialog.
   */
  function syncSummaryShell(mode: "wreck" | "chapter"): void {
    const screen = el("wreckScreen");
    if (screen) {
      screen.dataset.mode = mode;
      screen.setAttribute("role", mode === "wreck" ? "alertdialog" : "dialog");
      screen.setAttribute("aria-modal", "true");
      screen.setAttribute("aria-labelledby", "wreck-title");
      screen.setAttribute(
        "aria-describedby",
        mode === "wreck" ? "wreck-cause" : "wreck-cause chapter-close",
      );
    }
    const kicker = el("wreckKicker");
    if (kicker) kicker.textContent = mode === "wreck" ? text.wreckKicker : text.journalKicker;
    const wreckLedger = el("wreckLedger");
    if (wreckLedger) wreckLedger.hidden = mode !== "wreck";
    const chapterLedger = el("chapterLedger");
    if (chapterLedger) chapterLedger.hidden = mode !== "chapter";
    const closeLine = el("chapterClose");
    if (closeLine) closeLine.hidden = mode !== "chapter";
    for (const key of ["journalDecor", "journalChapter", "journalNav"]) {
      const node = el(key);
      if (node) node.hidden = mode !== "chapter";
    }
  }

  /** Fill the terminal wreck screen. Presentation only; the caller shows and focuses it. */
  function renderWreck(
    s: SaveState,
    stranded: boolean,
    cause: string,
    // Records drive the Best/Voyages rows and the NEW BEST stamp.
    records: WreckRecords,
    // Difficulty naming comes from the Difficulty module, not a second preset table.
    difficulty: Pick<DifficultyModule, "label">,
  ): void {
    const set = (key: string, v: string) => {
      const e = el(key);
      if (e) e.textContent = v;
    };
    syncSummaryShell("wreck");
    set("wreckTitle", stranded ? text.wreckTitleStranded : text.wreckTitleDead);
    set("wreckCause", cause);
    set("wreckWaypoint", text.formatSectorWaypoint(s.jumpCount));
    const gear = [...s.modules, ...s.carriages].filter((v) => v && v !== text.noneState);
    set("wreckBuild", text.formatWreckBuild(s.engineTier, s.weaponTier, gear));
    const hull = hullPercent(s.hull, config.MAX_HULL);
    const fuel = Math.floor(s.fuel);
    const flux = Math.floor(s.flux);
    const rep = Math.floor(s.rep);
    // Split resources plus realm/difficulty from the snapshot; the dt already says Realm, so the raw name only.
    if (s.dimName) set("wreckRealm", s.dimName);
    if (s.difficulty) {
      set("wreckDifficulty", difficulty.label(s.difficulty));
    }
    set("wreckHull", `${hull}%`);
    set("wreckFuel", String(fuel));
    set("wreckFlux", String(flux));
    set("wreckRep", String(rep));
    set("wreckVoyages", String(records.voyages));
    set("wreckBest", text.formatSectorWaypoint(records.bestWaypoint));
    // Best row hides when best equals final (Waypoint row already carries it; stamp covers new best).
    const bestRow = el("wreckBestRow");
    if (bestRow) bestRow.hidden = records.bestWaypoint === s.jumpCount;
    const stamp = el("wreckStamp");
    if (stamp) stamp.hidden = !records.newBest;
    set("btnNewVoyage", text.btnNewVoyage);
  }

  /** Fill one scrapbook Journal page on the same shell. Never touches records. */
  function renderJournal(
    page: JournalPage | null,
    pageIndex: number,
    totalPages: number,
    difficulty: Pick<DifficultyModule, "label">,
  ): void {
    const set = (key: string, v: string) => {
      const e = el(key);
      if (e) e.textContent = v;
    };
    syncSummaryShell("chapter");
    const stamp = el("wreckStamp");
    if (stamp) stamp.hidden = true;
    set("wreckTitle", text.journalTitle);
    if (!page) {
      set("wreckCause", text.journalEmpty);
      const chapterStamp = el("journalChapter");
      if (chapterStamp) {
        chapterStamp.textContent = "";
        chapterStamp.hidden = true;
      }
      const emptyLedger = el("chapterLedger");
      if (emptyLedger) {
        emptyLedger.replaceChildren();
        emptyLedger.hidden = true;
      }
      set("chapterClose", text.journalEmptyHint);
      const emptyClose = el("chapterClose");
      if (emptyClose) emptyClose.hidden = false;
      const emptyNav = el("journalNav");
      if (emptyNav) emptyNav.hidden = true;
      set("btnNewVoyage", text.btnChapterContinue);
      return;
    }
    const waypoint = text.formatSectorWaypoint(page.waypoint);
    set("wreckCause", text.formatChapterPremise(page.realm, waypoint));
    set("journalChapter", text.formatJournalChapter(page.chapter));
    const ledger = el("chapterLedger");
    if (ledger) {
      ledger.replaceChildren();
      const rows: Array<{ row: string; label: string; value: string }> = [
        { row: "waypoint", label: text.journalRowWaypoint, value: waypoint },
        {
          row: "problem",
          label: text.journalRowProblem,
          value: text.formatProblemTag(page.problemTag),
        },
        {
          row: "steps",
          label: text.journalRowSteps,
          value: text.formatJournalSteps(page.stepsResolved, page.stepsTotal),
        },
        { row: "realm", label: text.journalRowRealm, value: page.realm || text.noneState },
        {
          row: "difficulty",
          label: text.journalRowDifficulty,
          value: difficulty.label(page.difficulty),
        },
      ];
      for (const item of rows) {
        const wrap = document.createElement("div");
        wrap.dataset.row = item.row;
        const dt = document.createElement("dt");
        dt.textContent = item.label;
        const dd = document.createElement("dd");
        dd.textContent = item.value;
        wrap.append(dt, dd);
        ledger.append(wrap);
      }
    }
    set("chapterClose", page.resolved ? text.chapterCloseResolved : text.chapterCloseUnresolved);
    const closeLine = el("chapterClose");
    if (closeLine) closeLine.hidden = false;
    set("btnNewVoyage", text.btnChapterContinue);
    const prev = el("journalPrev") as HTMLButtonElement | null;
    if (prev) {
      prev.textContent = text.journalPrev;
      prev.disabled = pageIndex <= 0;
    }
    const next = el("journalNext") as HTMLButtonElement | null;
    if (next) {
      next.textContent = text.journalNext;
      next.disabled = pageIndex >= totalPages - 1;
    }
    set("journalPage", text.formatJournalPage(pageIndex + 1, totalPages));
    const nav = el("journalNav");
    if (nav) nav.setAttribute("aria-label", text.journalNavLabel);
  }

  /**
   * Mechanical Brief shown after Survey: realm request tags plus the clue
   * trait from the same table that annotates actions. No plugin prose.
   */
  function renderBrief(s: SaveState, deps?: RenderDeps): void {
    const slot = el("briefSlot");
    if (!slot) return;
    const request = s.realmRequest;
    if (!request || !s.isSurveyed || s.tutorialInProgress) {
      if (slot.childElementCount > 0) slot.replaceChildren();
      delete slot.dataset.briefKey;
      return;
    }
    const node = deps?.getNode?.(request.nodeId);
    const realm = node?.label ?? s.dimName ?? request.nodeId;
    const key = [
      request.nodeId,
      request.problemTag,
      request.trait,
      request.step,
      request.status,
      realm,
    ].join("|");
    if (slot.dataset.briefKey === key) return;
    slot.dataset.briefKey = key;

    const article = document.createElement("article");
    article.className = "brief";
    article.setAttribute("aria-labelledby", "brief-title");

    const main = document.createElement("div");
    main.className = "brief-main";
    const title = document.createElement("h3");
    title.className = "brief-title";
    title.id = "brief-title";
    title.textContent = text.briefTitle;
    const kicker = document.createElement("p");
    kicker.className = "brief-kicker";
    kicker.textContent = `${realm} · ${text.formatProblemTag(request.problemTag)}`;
    const ask = document.createElement("div");
    ask.className = "brief-ask";
    const clue = document.createElement("span");
    clue.className = "trait-glyph";
    clue.setAttribute("role", "img");
    clue.setAttribute("aria-label", `${text.briefClueLabel}: ${traitLabel(request.trait)}`);
    clue.dataset.trait = request.trait;
    clue.textContent = traitGlyph(request.trait);
    const problemLine = document.createElement("p");
    problemLine.className = "brief-problem";
    problemLine.textContent = text.formatBriefProblem(request.problemTag);
    ask.append(clue);
    // Base traits stay glyph-only; unknown plugin traits carry a readable name
    // so two fallback glyphs never look identical.
    if (!isKnownTrait(request.trait)) {
      const name = document.createElement("span");
      name.className = "trait-name";
      name.textContent = traitLabel(request.trait);
      ask.append(name);
    }
    ask.append(problemLine);
    main.append(title, kicker, ask);
    if (request.status === "resolved") {
      const resolved = document.createElement("p");
      resolved.className = "brief-resolved";
      resolved.textContent = text.briefResolvedLabel;
      main.append(resolved);
    }

    const rail = document.createElement("div");
    rail.className = "brief-rail";
    const stepLabel = document.createElement("p");
    stepLabel.className = "brief-step-label";
    stepLabel.textContent = text.briefStepLabel;
    const step = document.createElement("p");
    step.className = "brief-step";
    step.textContent = String(request.step);
    rail.append(stepLabel, step);

    article.append(main, rail);
    slot.replaceChildren(article);
  }

  function renderVitals(
    s: SaveState,
    travel: ActionQuote,
    maxEnergy: number,
    deps?: RenderDeps,
  ): void {
    const loc = el("locationName");
    if (loc) loc.textContent = text.formatDimName(s.dimName);
    const set = (key: string, v: string | number) => {
      const e = el(key);
      if (e) e.textContent = String(v);
    };
    set("statHull", text.formatPct(hullPercent(s.hull, config.MAX_HULL)));
    set("statFuel", Math.floor(s.fuel));
    set("statEnergy", text.formatStatPair(s.energy, maxEnergy));
    set("statFlux", Math.floor(s.flux));
    set("statRep", Math.floor(s.rep));
    set("statSector", text.formatSectorWaypoint(s.jumpCount));
    set("eqEngine", text.formatTier(s.engineTier));
    set("eqWeapon", text.formatTier(s.weaponTier));
    set("eqModule", text.formatModuleCapacity(s.modules, moduleCapacity(s.carriages, lookup)));
    set("eqCarriage", text.formatCarriageCapacity(s.carriages, maxCarriages(s.engineTier)));
    const node = deps?.getNode?.(s.dimId);
    const nodeLabel = node?.label ?? s.dimId;
    const cost = costOf(travel, "fuel");
    const lt = el("locationType");
    if (lt) lt.textContent = text.formatDimType(nodeLabel);
    const codex = el("dimTypeCodex");
    if (codex) codex.textContent = nodeLabel;
    const hullEl = el("statHull");
    if (hullEl)
      hullEl.style.color =
        s.hull <= config.CRITICAL_HULL_THRESHOLD ? "var(--danger)" : "var(--success)";
    const fuelEl = el("statFuel");
    if (fuelEl) fuelEl.style.color = s.fuel < cost ? "var(--danger)" : "var(--action)";
    const energyEl = el("statEnergy");
    if (energyEl) energyEl.style.color = s.energy === 0 ? "var(--warning)" : "var(--energy)";
  }

  function renderActionButtons(s: SaveState, quotes: ActionButtonQuotes, deps?: RenderDeps): void {
    const node = deps?.getNode?.(s.dimId);
    const isHub = node?.isHub ?? s.dimId === "hub";
    const ex = el("btnExplore");
    if (ex) {
      const exploreCost = costOf(quotes.survey, "energy");
      ex.textContent = isHub ? text.btnExploreHub(exploreCost) : text.btnExploreClosed(exploreCost);
      (ex as HTMLButtonElement).disabled = !quotes.survey.available;
    }
    const travelCost = costOf(quotes.travel, "fuel");
    const tr = el("btnTravel");
    if (tr) {
      tr.textContent = text.btnJump(travelCost);
      (tr as HTMLButtonElement).disabled = !quotes.travel.available;
    }
    const burner = el("burnerOffers");
    const showBurner = s.fuel < travelCost && quotes.burner.length > 0;
    if (burner) burner.hidden = !showBurner;
    const burnerTitle = el("burnerTitle");
    if (burnerTitle) burnerTitle.textContent = text.burnerTitle;
    if (burner) {
      let host = burner.querySelector<HTMLElement>(".burner-buttons");
      if (!host) {
        host = document.createElement("div");
        host.className = "burner-buttons";
        burner.append(host);
      }
      host.replaceChildren(...quotes.burner.map((offer) => renderBurnerButton(offer)));
    }
  }

  function renderBurnerButton(offer: BurnerOffer): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = cls.btnBurner;
    button.dataset.burnKind = offer.kind;
    button.dataset.burnItem = offer.itemName ?? "";
    if (offer.kind === "plating") {
      button.id = ids.btnBurnPlating ?? "";
      button.textContent = text.btnBurnPlating(
        hullPercent(offer.hullCost, config.MAX_HULL),
        offer.fuel,
      );
    } else if (offer.kind === "module") {
      button.textContent = text.btnBurnModule(offer.itemName ?? "", offer.fuel);
    } else {
      button.textContent = text.btnBurnCarriage(offer.itemName ?? "", offer.fuel);
    }
    return button;
  }

  function renderForge(quotes: ForgeQuotes): void {
    const fe = el("btnForgeEng") as HTMLButtonElement | null;
    if (fe) {
      fe.disabled = !quotes.engine.available;
      if (quotes.engine.reason === "maxed") {
        renderShopEntry(fe, {
          kind: "Engine",
          name: text.forgeEngineName,
          desc: text.forgeMaxed,
          status: "Maxed",
        });
      } else {
        const lowFuel = quotes.engine.requirements.find((req) => req.key === "fuel" && !req.met);
        renderShopEntry(fe, {
          kind: "Engine",
          name: text.forgeEngineName,
          desc: [
            text.forgeEngineDesc(config.TRAVEL_TIER_MULT),
            lowFuel ? text.forgeLowFuel(Number(lowFuel.required)) : "",
          ]
            .filter(Boolean)
            .join(" "),
          cost: `${costOf(quotes.engine, "flux")} Flux`,
          gains: ["+1 Max Energy"],
        });
      }
    }
    const fw = el("btnForgeWpn") as HTMLButtonElement | null;
    if (fw) {
      fw.disabled = !quotes.weapon.available;
      if (quotes.weapon.reason === "maxed") {
        renderShopEntry(fw, {
          kind: "Weapon",
          name: text.forgeWeaponName,
          desc: text.forgeMaxed,
          status: "Maxed",
        });
      } else {
        renderShopEntry(fw, {
          kind: "Weapon",
          name: text.forgeWeaponName,
          desc: text.forgeWeaponDesc,
          cost: `${costOf(quotes.weapon, "flux")} Flux`,
        });
      }
    }
    const lbl = el("lblForge");
    if (lbl) lbl.textContent = text.lblForge;
  }

  function appendLog(message: string, styleClass = cls.logSystem): void {
    const log = el("storyLog");
    if (!log) return;
    const div = document.createElement("div");
    div.className = `${cls.logEntry} ${styleClass}`;
    const encounterTitle = /^<b>([\s\S]*?)<\/b>([\s\S]*)$/.exec(message);
    if (encounterTitle) {
      const title = document.createElement("b");
      title.textContent = encounterTitle[1] ?? "";
      div.append(title, document.createTextNode(encounterTitle[2] ?? ""));
    } else {
      div.textContent = message;
    }
    while (log.childElementCount >= MAX_LOG_ENTRIES) log.firstElementChild?.remove();
    log.appendChild(div);
    // Defer the forced layout to the next frame; per-append sync layout thrashes on long sessions.
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        log.scrollTop = log.scrollHeight;
      });
    } else {
      log.scrollTop = log.scrollHeight;
    }
  }

  return {
    renderWreck,
    renderJournal,
    renderBrief,
    renderVitals,
    renderActionButtons,
    renderForge,
    appendLog,
  };
}
