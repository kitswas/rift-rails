// Menu module: encounter/yard action menu rendering and sync.
import type { Registry } from "../game/registry";
import type { Voyage } from "../game/voyage";
import type { ActionId, DeepReadonly, GameData } from "../game/types";
import type { ActionQuote, QuoteAmount, QuoteRequirement, QuoteStatus } from "../game/actionQuote";
import { resolveMissionQuote, resolveYardQuote } from "../game/actionQuote";
import { actionTrait, isKnownTrait, traitGlyph, traitLabel } from "../game/requests";
import { el } from "./dom";
import { renderShopEntry } from "./shopEntry";

export interface MenuDeps {
  voyage: Pick<Voyage, "getSnapshot">;
  registry: Pick<Registry, "getMission" | "getYardItem">;
  getQuote: (actionId: ActionId) => ActionQuote;
  /** Content slices the menu renders with; main.ts passes them from the content graph. */
  content: DeepReadonly<Pick<GameData, "text" | "resources" | "phases">>;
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
  /** Visual trait mark, only on encounter tickets while a Realm Request is open. */
  trait: { glyph: string; key: string; ariaLabel: string; label: string | null } | null;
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

  const head = span("action-head");
  if (parts.trait) {
    const mark = span("action-trait", parts.trait.glyph);
    if (parts.trait.label === null) {
      mark.setAttribute("role", "img");
      mark.setAttribute("aria-label", parts.trait.ariaLabel);
    } else {
      // The visible label names the unknown trait; keep the fallback glyph visual only.
      mark.setAttribute("aria-hidden", "true");
    }
    mark.dataset.trait = parts.trait.key;
    head.append(mark);
    if (parts.trait.label !== null) {
      head.append(span("action-trait-label", parts.trait.label));
    }
  }
  head.append(span("action-name", parts.name));
  const body = span("action-body", head, chips);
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
  const { text, resources, phases } = deps.content;
  let menuSeq = 0;

  const STATUS_LABELS: Record<QuoteStatus, string> = {
    locked: "Locked",
    "short-fuel": "Short on Fuel",
    "route-active": "Route active",
    owned: "Aboard",
    "carriage-full": "Slots full",
    "carriage-locked": "Locked by mission",
  };

  const formatAmount = (amount: QuoteAmount): string =>
    text.formatResVal(amount.amount, resources[amount.res] ?? amount.res);

  const formatCosts = (costs: QuoteAmount[]): string =>
    costs.length === 0 ? "Free" : costs.map(formatAmount).join(" · ");

  const formatGain = (gain: QuoteAmount): string => `+${formatAmount(gain)}`;

  const formatRequirement = (requirement: QuoteRequirement): string =>
    typeof requirement.required === "number"
      ? `${requirement.required} ${resources[requirement.key] ?? requirement.key}`
      : String(requirement.required);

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
    const encounter = phases.encounter;
    const yardCategory = phases.yard_category;
    hostEl.classList.toggle(
      "shop-grid",
      snap.phase === phases.mission_board || snap.phase === yardCategory,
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
              ? `Req: ${requirement.required} ${resources[requirement.key] ?? requirement.key}`
              : `Req: ${String(requirement.required)}`,
          );
        const costStrs = quote.costs.map((cost) =>
          text.formatResVal(cost.amount, resources[cost.res] ?? cost.res),
        );
        const odds =
          quote.odds === null ? null : Math.min(100, Math.max(0, Math.round(quote.odds * 100)));
        // At 100% there is no failure branch left to warn about.
        const fail =
          quote.failCosts.length && (odds === null || odds < 100)
            ? text.formatFail(
                quote.failCosts.map((cost) =>
                  text.formatResVal(cost.amount, resources[cost.res] ?? cost.res),
                ),
              )
            : null;
        const prodStrs = quote.gains.map((gain) =>
          text.formatResVal(gain.amount, resources[gain.res] ?? gain.res),
        );
        const traitKey = snap.realmRequest ? (actionTrait(actId) ?? quote.label) : null;
        renderActionTicket(b, {
          name: quote.label,
          costs: costStrs,
          gains: prodStrs,
          odds,
          fail,
          req: reqStrs.length ? reqStrs.join(", ") : null,
          trait:
            traitKey === null
              ? null
              : {
                  glyph: traitGlyph(traitKey),
                  key: traitKey,
                  ariaLabel: `${text.traitMarkLabel}: ${traitLabel(traitKey)}`,
                  label: isKnownTrait(traitKey) ? null : traitLabel(traitKey),
                },
        });
        b.disabled = !quote.available;
      }
    } else if (snap.phase === phases.mission_board) {
      for (const b of hostEl.querySelectorAll<HTMLButtonElement>("button")) {
        const missionId = b.dataset.missionId;
        if (!missionId) continue;
        const mission = registry.getMission(missionId);
        if (!mission) continue;
        const quote = resolveMissionQuote({ mission, state: snap });
        b.disabled = !quote.available;
        renderShopEntry(b, {
          kind: quote.steps ? `Route · ${quote.steps} stops` : "Contract",
          name: quote.label,
          ...(quote.desc === undefined ? {} : { desc: quote.desc }),
          cost: formatCosts(quote.costs),
          gains: quote.gains.filter((gain) => gain.amount > 0).map(formatGain),
          requires: quote.requirements.map(formatRequirement),
          ...(quote.status === undefined ? {} : { status: STATUS_LABELS[quote.status] }),
          locked: quote.status === "locked",
        });
      }
    } else if (snap.phase === yardCategory) {
      const protectedCarriages = snap.mission
        ? (registry.getMission(snap.mission.id)?.requiresCarriages ?? [])
        : [];
      for (const b of hostEl.querySelectorAll<HTMLButtonElement>("button")) {
        const yardId = b.dataset.yardId;
        if (!yardId) continue;
        const item = registry.getYardItem(yardId);
        if (!item) continue;
        const quote = resolveYardQuote({
          itemKey: yardId,
          item,
          state: snap,
          protectedCarriages,
        });
        b.disabled = !quote.available;
        renderShopEntry(b, {
          kind: resources[quote.category ?? ""] ?? quote.category ?? "",
          name: quote.label,
          ...(quote.desc === undefined ? {} : { desc: quote.desc }),
          cost: formatCosts(quote.costs),
          ...(quote.status === undefined ? {} : { status: STATUS_LABELS[quote.status] }),
        });
      }
    }
  };

  return { addMenuItem, clearMenu, syncActiveMenu };
}
