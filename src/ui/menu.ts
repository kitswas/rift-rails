// Menu module: encounter/yard action menu rendering and sync.
import { GAME_DATA } from "../game/data";
import type { Registry } from "../game/registry";
import type { Voyage } from "../game/voyage";
import { el } from "./dom";
import { renderShopEntry } from "./shopEntry";

export interface MenuDeps {
  voyage: Pick<Voyage, "getSnapshot" | "getActualCost" | "canAffordAction">;
  registry: Pick<Registry, "getAction" | "getMission" | "getYardItem">;
}

export interface MenuModule {
  addMenuItem(
    label: string,
    onClick: () => void,
    uiClass?: string,
    actId?: string,
    yardId?: string,
    missionId?: string,
  ): string;
  clearMenu(): void;
  syncActiveMenu(): void;
}

interface ActionTicket {
  name: string;
  costs: string[];
  gains: string[];
  odds: number | null;
  fail: string | null;
  req: string | null;
}

function span(cls: string, ...children: (Node | string)[]): HTMLSpanElement {
  const s = document.createElement("span");
  s.className = cls;
  s.append(...children);
  return s;
}

function chip(kind: string, text: string): HTMLSpanElement {
  return span(`action-chip action-chip-${kind}`, text);
}

/** Ticket-stub action button: body left, odds stub right, torn edge when disabled. */
function renderActionTicket(button: HTMLButtonElement, parts: ActionTicket): void {
  const chips = span("action-chips");
  if (parts.costs.length) chips.append(chip("cost", "COST"));
  for (const cost of parts.costs) chips.append(chip("cost", cost));
  if (parts.gains.length) chips.append(chip("gain", "GAIN"));
  for (const gain of parts.gains) chips.append(chip("gain", `+${gain}`));
  if (parts.fail) chips.append(chip("fail", parts.fail));
  if (parts.req) chips.append(chip("req", parts.req));

  const body = span("action-body", span("action-name", parts.name), chips);
  button.classList.add("action-ticket");
  if (parts.odds === null) {
    button.replaceChildren(body);
    return;
  }
  button.replaceChildren(
    body,
    span("action-rail", span("action-odds", `${parts.odds}%`), span("action-odds-label", "WIN")),
  );
}

export function createMenu(deps: MenuDeps): MenuModule {
  const { voyage, registry } = deps;
  let menuSeq = 0;

  const addMenuItem = (
    label: string,
    onClick: () => void,
    uiClass?: string,
    actId?: string,
    yardId?: string,
    missionId?: string,
  ): string => {
    const hostEl = el("encounter-choices");
    const id = actId ?? yardId ?? missionId ?? `menu-${menuSeq++}`;
    if (!hostEl) return id;
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (uiClass) b.className = uiClass;
    if (actId) b.dataset.actId = actId;
    if (yardId) b.dataset.yardId = yardId;
    if (missionId) b.dataset.missionId = missionId;
    b.addEventListener("click", onClick);
    hostEl.appendChild(b);
    return id;
  };

  const clearMenu = (): void => {
    const h = el("encounter-choices");
    if (h) h.replaceChildren();
  };

  const syncActiveMenu = (): void => {
    const hostEl = el("encounter-choices");
    if (!hostEl) return;
    const snap = voyage.getSnapshot();
    const encounter = GAME_DATA.phases.encounter;
    const yardCategory = GAME_DATA.phases.yard_category;
    hostEl.classList.toggle(
      "shop-grid",
      snap.phase === GAME_DATA.phases.mission_board || snap.phase === yardCategory,
    );
    if (snap.phase === encounter) {
      for (const node of Array.from(hostEl.children)) {
        const b = node as HTMLButtonElement;
        const actId = b.dataset.actId;
        if (!actId) continue;
        const act = registry.getAction(actId);
        if (!act) continue;
        const reqStrs: string[] = [];
        for (const [rKey, rVal] of Object.entries(act.requires ?? {})) {
          const current = (snap as unknown as Record<string, unknown>)[rKey];
          const met =
            typeof rVal === "number"
              ? typeof current === "number" && current >= rVal
              : current === rVal;
          // Only unmet requirements earn screen space.
          if (met) continue;
          reqStrs.push(
            typeof rVal === "number"
              ? `REQ ${GAME_DATA.text.formatHaveNeed(
                  typeof current === "number" ? Math.floor(current) : 0,
                  rVal,
                  GAME_DATA.resources[rKey] ?? rKey,
                  "/",
                )}`
              : `REQ ${String(rVal)}`,
          );
        }
        const costStrs = act.consumes.map((rule) => {
          const have = (snap as unknown as Record<string, unknown>)[rule.res];
          return GAME_DATA.text.formatHaveNeed(
            typeof have === "number" ? Math.floor(have) : 0,
            voyage.getActualCost(rule),
            GAME_DATA.resources[rule.res] ?? rule.res,
            "/",
          );
        });
        const odds = act.probability
          ? Math.min(100, Math.max(0, Math.round(act.probability(snap, GAME_DATA.config) * 100)))
          : null;
        // At 100% there is no failure branch left to warn about.
        const fail =
          act.failConsumes?.length && (odds === null || odds < 100)
            ? GAME_DATA.text.formatFail(
                act.failConsumes.map((rule) =>
                  GAME_DATA.text.formatResVal(
                    voyage.getActualCost(rule),
                    GAME_DATA.resources[rule.res] ?? rule.res,
                  ),
                ),
              )
            : null;
        const prodStrs = (act.produces ?? []).map((rule) =>
          GAME_DATA.text.formatResVal(
            rule.amount(snap, GAME_DATA.config),
            GAME_DATA.resources[rule.res] ?? rule.res,
          ),
        );
        renderActionTicket(b, {
          name: act.label,
          costs: costStrs,
          gains: prodStrs,
          odds,
          fail,
          req: reqStrs.length ? reqStrs.join(", ") : null,
        });
        b.disabled = !voyage.canAffordAction(act);
      }
    } else if (snap.phase === GAME_DATA.phases.mission_board) {
      for (const node of Array.from(hostEl.children)) {
        const b = node as HTMLButtonElement;
        const missionId = b.dataset.missionId;
        if (!missionId) continue;
        const mission = registry.getMission(missionId);
        if (!mission) continue;
        const locked = mission.repReq > snap.rep;
        const short = mission.costFuel > snap.fuel;
        const routeBusy = mission.steps.length > 0 && !!snap.mission;
        b.disabled = locked || short || routeBusy;
        renderShopEntry(b, {
          kind: mission.steps.length > 0 ? `Route · ${mission.steps.length} stops` : "Contract",
          name: mission.label,
          desc: mission.desc,
          cost:
            mission.costFuel > 0
              ? GAME_DATA.text.formatHaveNeed(
                  Math.floor(snap.fuel),
                  mission.costFuel,
                  GAME_DATA.resources.fuel ?? "Fuel",
                )
              : "Free",
          gains: [
            `+${mission.rewardFlux} Flux`,
            ...(mission.rewardRep > 0 ? [`+${mission.rewardRep} Rep`] : []),
          ],
          requires:
            mission.repReq > 0
              ? [
                  GAME_DATA.text.formatHaveNeed(
                    Math.floor(snap.rep),
                    mission.repReq,
                    GAME_DATA.resources.rep ?? "Rep",
                  ),
                ]
              : [],
          status: locked
            ? "Locked"
            : short
              ? "Short on Fuel"
              : routeBusy
                ? "Route active"
                : undefined,
          locked,
        });
      }
    } else if (snap.phase === yardCategory) {
      for (const node of Array.from(hostEl.children)) {
        const b = node as HTMLButtonElement;
        const yardId = b.dataset.yardId;
        if (!yardId) continue;
        const item = registry.getYardItem(yardId);
        if (!item) continue;
        const currentEq =
          (snap as unknown as Record<string, string>)[item.type] ?? GAME_DATA.text.noneState;
        const owned = currentEq === item.name;
        b.disabled = owned || snap.flux < item.cost;
        renderShopEntry(b, {
          kind: GAME_DATA.resources[item.type] ?? item.type,
          name: item.name,
          desc:
            !owned && currentEq !== GAME_DATA.text.noneState
              ? `${item.desc} Replaces ${currentEq}.`
              : item.desc,
          cost: GAME_DATA.text.formatHaveNeed(
            Math.floor(snap.flux),
            item.cost,
            GAME_DATA.resources.flux ?? "Flux",
          ),
          status: owned ? "Aboard" : undefined,
        });
      }
    }
  };

  return { addMenuItem, clearMenu, syncActiveMenu };
}
