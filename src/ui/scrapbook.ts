// Scrapbook UI component: renders chapter journal spreads and owns the 3D
// page-leaf turn. main.ts owns state/navigation; this module owns presentation.
import type { DifficultyModule } from "../game/difficulty";
import type { JournalPage } from "../game/requests";
import type { DeepReadonly, GameData } from "../game/types";

export type JournalDirection = "enter" | "next" | "prev";

export type ScrapbookContent = DeepReadonly<Pick<GameData, "dom" | "text">>;

export interface ScrapbookArt {
  render(dimName: string, callback?: (markup: string) => void): string;
}

export interface ScrapbookModule {
  render(
    page: JournalPage | null,
    pageIndex: number,
    totalPages: number,
    difficulty: Pick<DifficultyModule, "label">,
    direction?: JournalDirection,
  ): void;
}

const ENTER_CLASS = "scrapbook-enter";
const LEAF_FALLBACK_MS = 900;

export function createScrapbook(
  root: HTMLElement,
  content: ScrapbookContent,
  art?: ScrapbookArt,
): ScrapbookModule {
  const ids = content.dom.ids;
  const text = content.text;
  const leftPage = root.querySelector<HTMLElement>(".scrapbook-page--left");
  const rightPage = root.querySelector<HTMLElement>(".scrapbook-page--right");
  const artHost = leftPage?.querySelector<HTMLElement>("[data-journal-art]") ?? null;
  let rendered = false;
  let hadPage = false;
  let currentLeaf: HTMLElement | null = null;
  let currentHold: HTMLElement | null = null;
  let leafTimer: ReturnType<typeof window.setTimeout> | undefined;

  function byId<E extends HTMLElement>(key: string): E | null {
    const id = ids[key];
    return id ? root.querySelector<E>(`#${id}`) : null;
  }

  function setText(key: string, value: string): void {
    const node = byId(key);
    if (node) node.textContent = value;
  }

  function decorField(selector: string, value: string): void {
    const node = root.querySelector<HTMLElement>(selector);
    if (node) node.textContent = value;
  }

  function clearArtHost(host: HTMLElement): void {
    for (const image of host.querySelectorAll("img.scrapbook-art-image")) image.remove();
    host.classList.remove("has-art");
    delete host.dataset.journalArtRealm;
  }

  /** Paint the shared waypoint artwork into the live photo and any leaf clone. */
  function applyArt(realm: string, markup: string): void {
    if (!markup) return;
    const template = document.createElement("template");
    template.innerHTML = markup;
    const source = template.content.querySelector<HTMLImageElement>("img");
    const src = source?.getAttribute("src") ?? "";
    if (!/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(src)) return;
    for (const host of root.querySelectorAll<HTMLElement>("[data-journal-art]")) {
      if (host.dataset.journalArtRealm !== realm) continue;
      host.classList.add("has-art");
      if (host.querySelector("img.scrapbook-art-image")) continue;
      const image = document.createElement("img");
      image.className = "scrapbook-art-image";
      image.src = src;
      image.alt = "";
      host.append(image);
    }
  }

  function requestArt(realm: string): void {
    if (!artHost) return;
    clearArtHost(artHost);
    if (!realm) return;
    artHost.dataset.journalArtRealm = realm;
    if (!art) return;
    const cached = art.render(realm, (markup) => applyArt(realm, markup));
    if (cached) applyArt(realm, cached);
  }

  function motionAllowed(): boolean {
    return (
      typeof window.matchMedia !== "function" ||
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function stackedLayout(): boolean {
    return (
      typeof window.matchMedia === "function" && window.matchMedia("(max-width: 760px)").matches
    );
  }

  /** Pin an overlay to one live page's exact box (stacked mobile hinge math). */
  function positionOverlay(overlay: HTMLElement, page: HTMLElement): void {
    const panel = root.getBoundingClientRect();
    const rect = page.getBoundingClientRect();
    overlay.style.left = `${rect.left - panel.left - root.clientLeft}px`;
    overlay.style.top = `${rect.top - panel.top - root.clientTop}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    overlay.style.right = "auto";
    overlay.style.bottom = "auto";
  }

  /** Clone one live page for the turning leaf, safely inert and id-free. */
  function cloneLeafPage(page: HTMLElement): HTMLElement {
    const clone = page.cloneNode(true) as HTMLElement;
    clone.removeAttribute("id");
    clone.setAttribute("aria-hidden", "true");
    clone.setAttribute("inert", "");
    clone.classList.add("scrapbook-page--clone");
    for (const node of clone.querySelectorAll<HTMLElement>("[id]")) node.removeAttribute("id");
    // Inert removes the cloned page from interaction without changing how its
    // controls look; disabling them would paint faded buttons on the turning paper.
    for (const control of clone.querySelectorAll<HTMLButtonElement>("button"))
      control.tabIndex = -1;
    for (const link of clone.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      link.tabIndex = -1;
    }
    return clone;
  }

  function removeLeaf(leaf: HTMLElement): void {
    if (currentLeaf !== leaf) return;
    if (leafTimer !== undefined) {
      window.clearTimeout(leafTimer);
      leafTimer = undefined;
    }
    leaf.remove();
    currentHold?.remove();
    currentLeaf = null;
    currentHold = null;
  }

  function clearLeaf(): void {
    if (currentLeaf) removeLeaf(currentLeaf);
    else {
      currentHold?.remove();
      currentHold = null;
    }
  }

  function playTurn(
    direction: "next" | "prev",
    oldLeft: HTMLElement,
    oldRight: HTMLElement,
    newLeft: HTMLElement,
    newRight: HTMLElement,
  ): void {
    clearLeaf();
    if (!motionAllowed()) return;

    const leaf = document.createElement("div");
    leaf.className = `scrapbook-leaf scrapbook-leaf--${direction}`;
    leaf.setAttribute("aria-hidden", "true");
    const front = document.createElement("div");
    front.className = "scrapbook-leaf-face scrapbook-leaf-face--front";
    const back = document.createElement("div");
    back.className = "scrapbook-leaf-face scrapbook-leaf-face--back";
    // The stationary half keeps the old spread visible until the turning leaf
    // covers it; only then may the incoming base page show through.
    const hold = document.createElement("div");
    hold.setAttribute("aria-hidden", "true");
    if (direction === "next") {
      // Right page (front R) flips over the spine to become the next left page (back L).
      hold.className = "scrapbook-hold scrapbook-hold--left";
      hold.append(oldLeft);
      front.append(oldRight);
      back.append(cloneLeafPage(newLeft));
    } else {
      // Left page (front L) flips back across the spine to become the prior right page (back R).
      hold.className = "scrapbook-hold scrapbook-hold--right";
      hold.append(oldRight);
      front.append(oldLeft);
      back.append(cloneLeafPage(newRight));
    }
    leaf.append(front, back);
    if (stackedLayout() && leftPage && rightPage) {
      // Mobile stacks left over right; the hinge is the horizontal spine between
      // them. Next turns the bottom/right page upward; previous turns the
      // top/left page downward.
      positionOverlay(leaf, direction === "next" ? rightPage : leftPage);
      positionOverlay(hold, direction === "next" ? leftPage : rightPage);
    }
    root.append(hold, leaf);
    currentHold = hold;
    currentLeaf = leaf;
    leaf.addEventListener("animationend", (event) => {
      if (event.target === leaf) removeLeaf(leaf);
    });
    leaf.addEventListener("animationcancel", () => removeLeaf(leaf));
    leafTimer = window.setTimeout(() => removeLeaf(leaf), LEAF_FALLBACK_MS);
  }

  function renderEmpty(): void {
    root.dataset.journalView = "empty";
    setText("journalTitle", text.journalTitle);
    setText("journalCause", text.journalEmpty);
    setText("journalChapter", "");
    const chapter = byId("journalChapter");
    if (chapter) chapter.hidden = true;
    const ledger = byId("chapterLedger");
    if (ledger) {
      ledger.replaceChildren();
      ledger.hidden = true;
    }
    setText("chapterClose", text.journalEmptyHint);
    const close = byId("chapterClose");
    if (close) close.hidden = false;
    const nav = byId("journalNav");
    if (nav) nav.hidden = true;
    const prev = byId<HTMLButtonElement>("journalPrev");
    if (prev) prev.disabled = true;
    const next = byId<HTMLButtonElement>("journalNext");
    if (next) next.disabled = true;
    setText("journalPage", "");
    setText("journalContinue", text.btnChapterContinue);
    const ticket = root.querySelector<HTMLElement>("[data-journal-ticket]");
    if (ticket) ticket.hidden = true;
    decorField("[data-journal-photo-realm]", "");
    decorField("[data-journal-photo-waypoint]", "");
    requestArt("");
  }

  function renderPage(
    page: JournalPage,
    pageIndex: number,
    totalPages: number,
    difficulty: Pick<DifficultyModule, "label">,
  ): void {
    root.dataset.journalView = "page";
    const waypoint = text.formatSectorWaypoint(page.waypoint);
    setText("journalTitle", text.journalTitle);
    setText("journalCause", text.formatChapterPremise(page.realm, waypoint));
    setText("journalChapter", text.formatJournalChapter(page.chapter));
    const chapter = byId("journalChapter");
    if (chapter) chapter.hidden = false;

    const ledger = byId("chapterLedger");
    if (ledger) {
      ledger.replaceChildren();
      ledger.hidden = false;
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

    setText(
      "chapterClose",
      page.resolved ? text.chapterCloseResolved : text.chapterCloseUnresolved,
    );
    const close = byId("chapterClose");
    if (close) close.hidden = false;
    setText("journalContinue", text.btnChapterContinue);

    const prev = byId<HTMLButtonElement>("journalPrev");
    if (prev) {
      prev.textContent = text.journalPrev;
      prev.disabled = pageIndex <= 0;
    }
    const next = byId<HTMLButtonElement>("journalNext");
    if (next) {
      next.textContent = text.journalNext;
      next.disabled = pageIndex >= totalPages - 1;
    }
    setText("journalPage", text.formatJournalPage(pageIndex + 1, totalPages));
    const nav = byId("journalNav");
    if (nav) {
      nav.hidden = false;
      nav.setAttribute("aria-label", text.journalNavLabel);
    }

    const ticket = root.querySelector<HTMLElement>("[data-journal-ticket]");
    if (ticket) ticket.hidden = false;
    decorField("[data-journal-photo-realm]", page.realm || text.noneState);
    decorField("[data-journal-photo-waypoint]", waypoint);
    decorField("[data-journal-ticket-chapter]", text.formatJournalChapter(page.chapter));
    decorField("[data-journal-ticket-waypoint]", waypoint);
    requestArt(page.realm);
  }

  return {
    render(page, pageIndex, totalPages, difficulty, direction = "enter") {
      clearLeaf();
      const canTurn = rendered && hadPage && page !== null && leftPage && rightPage;
      const oldLeft = canTurn ? cloneLeafPage(leftPage) : null;
      const oldRight = canTurn ? cloneLeafPage(rightPage) : null;

      root.classList.remove(ENTER_CLASS);
      if (page) renderPage(page, pageIndex, totalPages, difficulty);
      else renderEmpty();

      rendered = true;
      hadPage = page !== null;

      if (canTurn && oldLeft && oldRight && leftPage && rightPage && motionAllowed()) {
        if (direction === "next" || direction === "prev") {
          // Force layout before mounting the leaf so every turn restarts cleanly.
          void root.offsetWidth;
          playTurn(direction, oldLeft, oldRight, leftPage, rightPage);
          return;
        }
      }

      if (direction === "enter" && motionAllowed()) {
        void root.offsetWidth;
        root.classList.add(ENTER_CLASS);
      }
    },
  };
}
