// Menu module: encounter/yard action menu rendering and sync.
import { GAME_DATA } from "../game/data";
import type { Registry } from "../game/registry";
import type { Voyage } from "../game/voyage";
import type { ActionId } from "../game/types";
import type { ActionQuote } from "../game/actionQuote";
import { resolveMissionQuote, resolveYardQuote } from "../game/actionQuote";
import { el } from "./dom";
import { renderShopEntry } from "./shopEntry";

export interface MenuDeps {
  voyage: Pick<Voyage, "getSnapshot">;
  registry: Pick<Registry, "getMission" | "getYardItem">;
  getQuote: (actionId: ActionId) => ActionQuote;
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
  for (const cost of parts.costs) chips.append(chip("cost", `-${cost}`));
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
  const { voyage, registry, getQuote } = deps;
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
      for (const b of hostEl.querySelectorAll<HTMLButtonElement>("button")) {
        const actId = b.dataset.actId;
        if (!actId) continue;
        const quote = getQuote(actId);
        const reqStrs = quote.requirements
          .filter((requirement) => !requirement.met)
          .map((requirement) =>
            typeof requirement.required === "number"
              ? `Req: ${requirement.required} ${GAME_DATA.resources[requirement.key] ?? requirement.key}`
              : `Req: ${String(requirement.required)}`,
          );
        const costStrs = quote.costs.map((cost) =>
          GAME_DATA.text.formatResVal(cost.amount, GAME_DATA.resources[cost.res] ?? cost.res),
        );
        const odds =
          quote.odds === null ? null : Math.min(100, Math.max(0, Math.round(quote.odds * 100)));
        // At 100% there is no failure branch left to warn about.
        const fail =
          quote.failCosts.length && (odds === null || odds < 100)
            ? GAME_DATA.text.formatFail(
                quote.failCosts.map((cost) =>
                  GAME_DATA.text.formatResVal(
                    cost.amount,
                    GAME_DATA.resources[cost.res] ?? cost.res,
                  ),
                ),
              )
            : null;
        const prodStrs = quote.gains.map((gain) =>
          GAME_DATA.text.formatResVal(gain.amount, GAME_DATA.resources[gain.res] ?? gain.res),
        );
        renderActionTicket(b, {
          name: quote.label,
          costs: costStrs,
          gains: prodStrs,
          odds,
          fail,
          req: reqStrs.length ? reqStrs.join(", ") : null,
        });
        b.disabled = !quote.available;
      }
    } else if (snap.phase === GAME_DATA.phases.mission_board) {
      for (const b of hostEl.querySelectorAll<HTMLButtonElement>("button")) {
        const missionId = b.dataset.missionId;
        if (!missionId) continue;
        const mission = registry.getMission(missionId);
        if (!mission) continue;
        const quote = resolveMissionQuote({ mission, state: snap });
        b.disabled = !quote.available;
        const status =
          quote.reason === "locked"
            ? "Locked"
            : quote.reason === "short on fuel"
              ? "Short on Fuel"
              : quote.reason === "route active"
                ? "Route active"
                : undefined;
        renderShopEntry(b, {
          kind: mission.steps.length > 0 ? `Route · ${mission.steps.length} stops` : "Contract",
          name: mission.label,
          desc: mission.desc,
          cost: mission.costFuel > 0 ? `${mission.costFuel} Fuel` : "Free",
          gains: [
            `+${mission.rewardFlux} Flux`,
            ...(mission.rewardRep > 0 ? [`+${mission.rewardRep} Rep`] : []),
          ],
          requires: mission.repReq > 0 ? [`${mission.repReq} Rep`] : [],
          ...(status === undefined ? {} : { status }),
          locked: quote.reason === "locked",
        });
      }
    } else if (snap.phase === yardCategory) {
      for (const b of hostEl.querySelectorAll<HTMLButtonElement>("button")) {
        const yardId = b.dataset.yardId;
        if (!yardId) continue;
        const item = registry.getYardItem(yardId);
        if (!item) continue;
        const currentEq = snap[item.type] ?? GAME_DATA.text.noneState;
        const owned = currentEq === item.name;
        const quote = resolveYardQuote({ itemKey: yardId, item, state: snap });
        b.disabled = !quote.available;
        renderShopEntry(b, {
          kind: GAME_DATA.resources[item.type] ?? item.type,
          name: item.name,
          desc:
            !owned && currentEq !== GAME_DATA.text.noneState
              ? `${item.desc} Replaces ${currentEq}.`
              : item.desc,
          cost: `${item.cost} Flux`,
          ...(owned ? { status: "Aboard" } : {}),
        });
      }
    }
  };

  return { addMenuItem, clearMenu, syncActiveMenu };
}
