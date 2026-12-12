// Pure state→DOM render functions. No voyage/game logic here; main.ts owns state.
import { GAME_DATA } from "../game/data";
import type { Cutscene, SaveState } from "../game/types";
import { hullPercent } from "../game/voyage";
import { renderShopEntry } from "./shopEntry";

const ids = GAME_DATA.dom.ids;
const cls = GAME_DATA.dom.classes;

export type DomRefs = Record<string, HTMLElement | null>;

export interface RenderDeps {
  getTravelCost?: () => number;
  getDesperateHullCost?: () => number;
  getNode?: (id: string) => { label?: string; exploreCost?: number; isHub?: boolean } | undefined;
}

function travelCost(s: SaveState): number {
  return GAME_DATA.config.TRAVEL_BASE_FUEL_COST + s.engineTier * GAME_DATA.config.TRAVEL_TIER_MULT;
}

export function cacheDom(root: ParentNode = document): DomRefs {
  const refs: DomRefs = {};
  for (const [key, id] of Object.entries(ids)) {
    refs[key] = root.querySelector<HTMLElement>(`#${id}`);
  }
  refs["panes"] = null;
  return refs;
}

export function getRefs(): DomRefs {
  return cacheDom(document);
}

function el(key: string): HTMLElement | null {
  const id = ids[key];
  return id ? document.getElementById(id) : null;
}

/** Cross-voyage wreck records, supplied by main.ts showWreck. */
export interface WreckRecords {
  bestWaypoint: number;
  voyages: number;
  newBest: boolean;
}

/** Fill the terminal wreck screen. Presentation only; the caller shows and focuses it. */
export function renderWreck(
  s: SaveState,
  stranded: boolean,
  cause: string,
  // Records drive the Best/Voyages rows and the NEW BEST stamp.
  records: WreckRecords,
): void {
  const set = (key: string, v: string) => {
    const e = el(key);
    if (e) e.textContent = v;
  };
  set("wreckTitle", stranded ? GAME_DATA.text.wreckTitleStranded : GAME_DATA.text.wreckTitleDead);
  set("wreckCause", cause);
  set("wreckWaypoint", GAME_DATA.text.formatSectorWaypoint(s.jumpCount));
  const gear = [s.module, s.carriage, s.crew].filter((v) => v && v !== GAME_DATA.text.noneState);
  set("wreckBuild", GAME_DATA.text.formatWreckBuild(s.engineTier, s.weaponTier, gear));
  set("wreckContracts", String(s.completedMissions.length));
  set(
    "wreckStorylines",
    String(Object.values(s.storyProgress).filter((p) => p.status === "complete").length),
  );
  set("wreckCutscenes", String(s.seenCutscenes.length));
  const hull = hullPercent(s.hull, GAME_DATA.config.MAX_HULL);
  const fuel = Math.floor(s.fuel);
  const flux = Math.floor(s.flux);
  const rep = Math.floor(s.rep);
  // Split resources plus realm/difficulty from the snapshot; the dt already says Realm, so the raw name only.
  if (s.dimName) set("wreckRealm", s.dimName);
  if (s.difficulty) {
    set("wreckDifficulty", GAME_DATA.difficulties[s.difficulty]?.label ?? s.difficulty);
  }
  set("wreckHull", `${hull}%`);
  set("wreckFuel", String(fuel));
  set("wreckFlux", String(flux));
  set("wreckRep", String(rep));
  set("wreckVoyages", String(records.voyages));
  set("wreckBest", GAME_DATA.text.formatSectorWaypoint(records.bestWaypoint));
  // Best row hides when best equals final (Waypoint row already carries it; stamp covers new best).
  const bestRow = el("wreckBestRow");
  if (bestRow) bestRow.hidden = records.bestWaypoint === s.jumpCount;
  const stamp = el("wreckStamp");
  if (stamp) stamp.hidden = !records.newBest;
  set("btnNewVoyage", GAME_DATA.text.btnNewVoyage);
}

export function renderVitals(s: SaveState, deps?: RenderDeps): void {
  const loc = el("locationName");
  if (loc) loc.textContent = GAME_DATA.text.formatDimName(s.dimName);
  const set = (key: string, v: string | number) => {
    const e = el(key);
    if (e) e.textContent = String(v);
  };
  set("statHull", GAME_DATA.text.formatPct(hullPercent(s.hull, GAME_DATA.config.MAX_HULL)));
  set("statFuel", Math.floor(s.fuel));
  set(
    "statEnergy",
    GAME_DATA.text.formatStatPair(s.energy, GAME_DATA.config.START_ENERGY + s.engineTier),
  );
  set("statFlux", Math.floor(s.flux));
  set("statRep", Math.floor(s.rep));
  set("statSector", GAME_DATA.text.formatSectorWaypoint(s.jumpCount));
  set("eqEngine", GAME_DATA.text.formatTier(s.engineTier));
  set("eqWeapon", GAME_DATA.text.formatTier(s.weaponTier));
  set("eqModule", s.module);
  set("eqCarriage", s.carriage);
  set("eqCrew", s.crew);
  const node = deps?.getNode?.(s.dimId) ?? GAME_DATA.nodes[s.dimId];
  const nodeLabel = node?.label ?? s.dimId;
  const cost = deps?.getTravelCost?.() ?? travelCost(s);
  const lt = el("locationType");
  if (lt) lt.textContent = GAME_DATA.text.formatDimType(nodeLabel);
  const codex = el("dimTypeCodex");
  if (codex) codex.textContent = nodeLabel;
  const hullEl = el("statHull");
  if (hullEl)
    hullEl.style.color =
      s.hull <= GAME_DATA.config.CRITICAL_HULL_THRESHOLD ? "var(--danger)" : "var(--success)";
  const fuelEl = el("statFuel");
  if (fuelEl) fuelEl.style.color = s.fuel < cost ? "var(--danger)" : "var(--action)";
  const energyEl = el("statEnergy");
  if (energyEl) energyEl.style.color = s.energy === 0 ? "var(--warning)" : "var(--energy)";
}

export function renderActionButtons(
  s: SaveState,
  perms: { explore: boolean; travel: boolean },
  deps?: RenderDeps,
): void {
  const node = deps?.getNode?.(s.dimId) ?? GAME_DATA.nodes[s.dimId];
  const exploreCost = node?.exploreCost ?? 1;
  const isHub = node?.isHub ?? s.dimId === "hub";
  const ex = el("btnExplore");
  if (ex) {
    ex.textContent = isHub
      ? GAME_DATA.text.btnExploreHub(exploreCost)
      : GAME_DATA.text.btnExploreClosed(exploreCost);
    (ex as HTMLButtonElement).disabled = !(perms.explore && s.energy >= exploreCost);
  }
  const cost = deps?.getTravelCost?.() ?? travelCost(s);
  const tr = el("btnTravel");
  if (tr) {
    tr.textContent = GAME_DATA.text.btnJump(cost);
    (tr as HTMLButtonElement).disabled = !(perms.travel && s.fuel >= cost);
  }
  const despCost = deps?.getDesperateHullCost?.() ?? GAME_DATA.config.DESPERATE_HULL_COST;
  const dp = el("btnDesperate");
  if (dp) {
    dp.style.display = s.fuel < cost && s.hull > despCost && perms.travel ? "block" : "none";
    dp.textContent = GAME_DATA.text.btnDesperate(
      hullPercent(despCost, GAME_DATA.config.MAX_HULL),
      GAME_DATA.config.DESPERATE_FUEL_YIELD,
    );
  }
}

export function renderForge(s: SaveState, canForge: boolean): void {
  const FORGE_BASE = GAME_DATA.config.FORGE_BASE_FLUX_COST;
  const fe = el("btnForgeEng") as HTMLButtonElement | null;
  if (fe) {
    const maxed = s.engineTier >= GAME_DATA.config.MAX_TIER;
    const cost = (s.engineTier + 1) * FORGE_BASE;
    const nextJumpCost =
      GAME_DATA.config.TRAVEL_BASE_FUEL_COST +
      (s.engineTier + 1) * GAME_DATA.config.TRAVEL_TIER_MULT;
    fe.disabled = !canForge || maxed || s.flux < cost;
    renderShopEntry(
      fe,
      maxed
        ? {
            kind: "Engine",
            name: GAME_DATA.text.forgeEngineName,
            desc: GAME_DATA.text.forgeMaxed,
            status: "Maxed",
          }
        : {
            kind: "Engine",
            name: GAME_DATA.text.forgeEngineName,
            desc: [
              GAME_DATA.text.forgeEngineDesc(GAME_DATA.config.TRAVEL_TIER_MULT),
              s.fuel < nextJumpCost ? GAME_DATA.text.forgeLowFuel(nextJumpCost) : "",
            ]
              .filter(Boolean)
              .join(" "),
            cost: GAME_DATA.text.formatHaveNeed(
              Math.floor(s.flux),
              cost,
              GAME_DATA.resources.flux ?? "Flux",
            ),
            gains: ["+1 Max Energy"],
          },
    );
  }
  const fw = el("btnForgeWpn") as HTMLButtonElement | null;
  if (fw) {
    const maxed = s.weaponTier >= GAME_DATA.config.MAX_TIER;
    const cost = (s.weaponTier + 1) * FORGE_BASE;
    fw.disabled = !canForge || maxed || s.flux < cost;
    renderShopEntry(
      fw,
      maxed
        ? {
            kind: "Weapon",
            name: GAME_DATA.text.forgeWeaponName,
            desc: GAME_DATA.text.forgeMaxed,
            status: "Maxed",
          }
        : {
            kind: "Weapon",
            name: GAME_DATA.text.forgeWeaponName,
            desc: GAME_DATA.text.forgeWeaponDesc,
            cost: GAME_DATA.text.formatHaveNeed(
              Math.floor(s.flux),
              cost,
              GAME_DATA.resources.flux ?? "Flux",
            ),
          },
    );
  }
  const lbl = el("lblForge");
  if (lbl) lbl.textContent = GAME_DATA.text.lblForge;
}

const MAX_LOG_ENTRIES = 200;
export function appendLog(text: string, styleClass = cls.logSystem): void {
  const log = el("storyLog");
  if (!log) return;
  const div = document.createElement("div");
  div.className = `${cls.logEntry} ${styleClass}`;
  const encounterTitle = /^<b>([\s\S]*?)<\/b>([\s\S]*)$/.exec(text);
  if (encounterTitle) {
    const title = document.createElement("b");
    title.textContent = encounterTitle[1] ?? "";
    div.append(title, document.createTextNode(encounterTitle[2] ?? ""));
  } else {
    div.textContent = text;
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

export function renderCutscene(cut: Cutscene, beatIdx: number): void {
  const overlay = el("cutsceneOverlay");
  if (overlay) (overlay as HTMLElement & { hidden: boolean }).hidden = false;
  const beat = cut.beats[beatIdx];
  if (!beat) return;
  const total = cut.beats.length;
  let pips = "";
  for (let i = 0; i < total; i++) {
    pips += i <= beatIdx ? "✦ " : "✧ ";
  }
  const prog = el("cutsceneProgress");
  if (prog) {
    prog.textContent = pips.trim();
    prog.setAttribute("aria-label", GAME_DATA.text.formatCutsceneProgress(beatIdx + 1, total));
  }
  const body = el("cutsceneBody");
  if (body) body.textContent = beat.text;
  const a = el("cutsceneBtnA") as HTMLButtonElement | null;
  if (a) a.textContent = `[A] "${beat.choiceA}"`;
  const b = el("cutsceneBtnB") as HTMLButtonElement | null;
  if (b) b.textContent = `[B] "${beat.choiceB}"`;
  const choices = el("cutsceneChoices");
  if (choices) choices.replaceChildren();
}

export function hideCutscene(): void {
  const overlay = el("cutsceneOverlay");
  if (overlay) (overlay as HTMLElement & { hidden: boolean }).hidden = true;
}

export function renderPanels(phase: string): void {
  const map: Record<string, string> = {
    SETTINGS: "paneSettings",
    SENSORS: "paneSensors",
    BRIDGE: "paneBridge",
    FORGE: "paneForge",
    MANUAL: "paneManual",
  };
  const target = map[phase ?? "BRIDGE"] ?? "paneBridge";
  for (const id of Object.values(map)) {
    const p = document.getElementById(id);
    if (p) p.style.display = id === target ? "block" : "none";
  }
}
