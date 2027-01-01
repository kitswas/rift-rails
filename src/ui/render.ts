// Pure state→DOM render functions. No voyage/game logic here; main.ts owns state.
import type { BurnerOffer } from "../game/outfitting";
import { maxCarriages, moduleCapacity } from "../game/outfitting";
import type { DifficultyModule } from "../game/difficulty";
import type { ActionQuote } from "../game/actionQuote";
import type { DeepReadonly, GameData, JournalPage, SaveState } from "../game/types";
import { hullPercent } from "../game/voyage";
import { MAX_LOG_ENTRIES } from "../game/policy";
import { createScrapbook } from "./scrapbook";
import type { JournalDirection, ScrapbookArt, ScrapbookModule } from "./scrapbook";
import { renderShopEntry } from "./shopEntry";

/** Content slices the renderer reads; main.ts passes them from the content graph. */
export type RenderContent = DeepReadonly<
  Pick<GameData, "dom" | "text" | "config" | "yard" | "resources">
>;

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
    direction?: JournalDirection,
  ): void;
  renderVitals(s: SaveState, travel: ActionQuote, maxEnergy: number, deps?: RenderDeps): void;
  renderActionButtons(s: SaveState, quotes: ActionButtonQuotes, deps?: RenderDeps): void;
  renderForge(quotes: ForgeQuotes): void;
  appendLog(message: string, styleClass?: string): void;
}

export interface RenderOptions {
  art?: ScrapbookArt;
}

/** Binds the renderer to one content graph; nothing is captured at module scope. */
export function createRender(content: RenderContent, options: RenderOptions = {}): RenderModule {
  const ids = content.dom.ids;
  const cls = content.dom.classes;
  const text = content.text;
  const config = content.config;
  const resources = content.resources;
  const yardItems = Object.values(content.yard);
  const lookup = (name: string) => yardItems.find((item) => item.name === name);
  let scrapbook: ScrapbookModule | null = null;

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
    set("wreckKicker", text.wreckKicker);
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

  /** Fill one scrapbook Journal page in its native dialog. Never touches records. */
  function renderJournal(
    page: JournalPage | null,
    pageIndex: number,
    totalPages: number,
    difficulty: Pick<DifficultyModule, "label">,
    direction: JournalDirection = "enter",
  ): void {
    const kicker = el("journalKicker");
    if (kicker) kicker.textContent = text.journalKicker;
    const root = el("journalPanel");
    if (!root) return;
    scrapbook ??= createScrapbook(root, content, options.art);
    scrapbook.render(page, pageIndex, totalPages, difficulty, direction);
  }

  function renderOutfit(s: SaveState): void {
    const moduleCount = el("eqModuleCount");
    if (moduleCount) {
      moduleCount.textContent = text.formatModuleCapacity(
        s.modules.length,
        moduleCapacity(s.carriages, lookup),
      );
    }
    const moduleBody = el("eqModule");
    if (moduleBody) {
      moduleBody.replaceChildren();
      if (s.modules.length === 0) {
        const empty = document.createElement("span");
        empty.className = "outfit-empty";
        empty.textContent = text.noneState;
        moduleBody.append(empty);
      } else {
        s.modules.forEach((name, index) => {
          if (index > 0) moduleBody.append(document.createTextNode(" "));
          const chip = document.createElement("span");
          chip.className = "outfit-chip";
          chip.textContent = name;
          moduleBody.append(chip);
        });
      }
    }
    const carriageCount = el("eqCarriageCount");
    if (carriageCount) {
      carriageCount.textContent = text.formatCarriageCapacity(
        s.carriages.length,
        maxCarriages(s.engineTier),
      );
    }
    const carriageBody = el("eqCarriage");
    if (carriageBody) {
      carriageBody.replaceChildren();
      if (s.carriages.length === 0) {
        const empty = document.createElement("span");
        empty.className = "outfit-empty";
        empty.textContent = text.noneState;
        carriageBody.append(empty);
      } else {
        s.carriages.forEach((name, index) => {
          if (index > 0) carriageBody.append(document.createTextNode(" "));
          const row = document.createElement("span");
          row.className = "outfit-row";
          const label = document.createElement("span");
          label.className = "outfit-row-name";
          label.textContent = name;
          const mounts = document.createElement("span");
          mounts.className = "outfit-row-mounts";
          mounts.textContent = text.formatMountCount(lookup(name)?.moduleSlots ?? 0);
          row.append(label, document.createTextNode(" "), mounts);
          carriageBody.append(row);
        });
      }
    }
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
    renderOutfit(s);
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
    const labelCost = (button: HTMLElement, label: string, cost: string): void => {
      const action = document.createElement("span");
      action.className = "action-button-label";
      action.textContent = label;
      const stub = document.createElement("span");
      stub.className = "action-button-cost";
      stub.textContent = cost;
      button.replaceChildren(action, document.createTextNode(" "), stub);
    };
    const ex = el("btnExplore");
    if (ex) {
      const exploreCost = costOf(quotes.survey, "energy");
      labelCost(ex, text.exploreName(isHub), `${exploreCost} ${resources.energy}`);
      (ex as HTMLButtonElement).disabled = !quotes.survey.available;
    }
    const travelCost = costOf(quotes.travel, "fuel");
    const tr = el("btnTravel");
    if (tr) {
      labelCost(tr, text.travelName, `${travelCost} ${resources.fuel}`);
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
    renderVitals,
    renderActionButtons,
    renderForge,
    appendLog,
  };
}
