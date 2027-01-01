import { describe, expect, it } from "vitest";
import type { JournalPage } from "../src/game/types";
import { createScrapbook } from "../src/ui/scrapbook";
import type { ScrapbookArt } from "../src/ui/scrapbook";
import { TEST_CONTENT } from "./helpers/content";

const DIFFICULTY = { label: (id: string | undefined) => id ?? "" };

function makeRoot(): HTMLElement {
  const root = document.createElement("div");
  root.className = "wreck-panel";
  root.innerHTML = `
    <div class="scrapbook-page scrapbook-page--left">
      <div class="journal-decor" aria-hidden="true">
        <figure class="scrapbook-photo">
          <span class="scrapbook-diorama" data-journal-art>
            <span class="scrapbook-diorama-fallback"></span>
          </span>
          <figcaption>
            <span data-journal-photo-realm></span>
            <span data-journal-photo-waypoint></span>
          </figcaption>
        </figure>
        <span data-journal-ticket>
          <span data-journal-ticket-chapter></span>
          <span data-journal-ticket-waypoint></span>
        </span>
      </div>
      <p id="journal-kicker"></p>
      <span id="journal-chapter" hidden></span>
      <h1 id="journal-title"></h1>
      <p id="journal-cause"></p>
    </div>
    <div class="scrapbook-page scrapbook-page--right">
      <dl id="chapter-ledger" hidden></dl>
      <p id="chapter-close" hidden></p>
      <div class="wreck-footer">
        <nav id="journal-nav" hidden>
          <button id="journal-prev" type="button"></button>
          <span id="journal-page"></span>
          <button id="journal-next" type="button"></button>
        </nav>
        <button id="journal-continue" class="btn-start" type="button"></button>
      </div>
    </div>
  `;
  document.body.append(root);
  return root;
}

function page(overrides: Partial<JournalPage> = {}): JournalPage {
  return {
    chapter: 1,
    waypoint: 5,
    realm: "Overgrown Haven",
    difficulty: "normal",
    ...overrides,
  };
}

function artMarkup(src: string): string {
  return `<img class="art-vector" src="${src}" alt="Vector dimension diorama" />`;
}

describe("Scrapbook component artwork", () => {
  it("shows the named waypoint's game art and keeps the fallback until it arrives", () => {
    const root = makeRoot();
    const requested: string[] = [];
    let resolveArt: ((markup: string) => void) | undefined;
    const art: ScrapbookArt = {
      render(dimName, callback) {
        requested.push(dimName);
        resolveArt = callback;
        return "";
      },
    };
    const scrapbook = createScrapbook(root, TEST_CONTENT, art);
    const host = root.querySelector<HTMLElement>("[data-journal-art]")!;

    scrapbook.render(page(), 0, 1, DIFFICULTY);
    expect(requested).toEqual(["Overgrown Haven"]);
    expect(host.dataset.journalArtRealm).toBe("Overgrown Haven");
    expect(host.classList.contains("has-art")).toBe(false);
    expect(host.querySelector(".scrapbook-diorama-fallback")).not.toBeNull();

    resolveArt?.(artMarkup("data:image/svg+xml;base64,PHN2Zy8+"));
    const image = host.querySelector<HTMLImageElement>("img.scrapbook-art-image");
    expect(host.classList.contains("has-art")).toBe(true);
    expect(image?.getAttribute("src")).toBe("data:image/svg+xml;base64,PHN2Zy8+");
    expect(image?.getAttribute("alt")).toBe("");
    expect(image?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it("clears the old art when moving to another waypoint and ignores unsafe payloads", () => {
    const root = makeRoot();
    const cached = new Map<string, string>();
    const art: ScrapbookArt = {
      render(dimName, callback) {
        const markup = cached.get(dimName) ?? "";
        if (markup) callback?.(markup);
        return markup;
      },
    };
    const scrapbook = createScrapbook(root, TEST_CONTENT, art);
    const host = root.querySelector<HTMLElement>("[data-journal-art]")!;

    cached.set("Overgrown Haven", artMarkup("data:image/svg+xml;base64,PHN2Zy8+"));
    scrapbook.render(page(), 0, 2, DIFFICULTY);
    expect(host.querySelectorAll("img.scrapbook-art-image")).toHaveLength(1);

    scrapbook.render(page({ chapter: 2, realm: "Frozen Haven" }), 1, 2, DIFFICULTY, "enter");
    expect(host.querySelectorAll("img.scrapbook-art-image")).toHaveLength(0);
    expect(host.classList.contains("has-art")).toBe(false);
    expect(host.dataset.journalArtRealm).toBe("Frozen Haven");

    cached.set("Frozen Haven", artMarkup("javascript:alert(1)"));
    scrapbook.render(page({ chapter: 2, realm: "Frozen Haven" }), 1, 2, DIFFICULTY, "enter");
    expect(host.querySelectorAll("img.scrapbook-art-image")).toHaveLength(0);

    scrapbook.render(null, 0, 0, DIFFICULTY);
    expect(host.classList.contains("has-art")).toBe(false);
    expect(host.dataset.journalArtRealm).toBeUndefined();
  });

  it("turns the right page forward and the left page backward, holding the old spread", () => {
    const root = makeRoot();
    const scrapbook = createScrapbook(root, TEST_CONTENT, {
      render: () => "",
    });
    const first = page({ chapter: 1, waypoint: 5, realm: "Overgrown Haven" });
    const second = page({ chapter: 2, waypoint: 10, realm: "Frozen Haven" });

    scrapbook.render(first, 0, 2, DIFFICULTY);
    scrapbook.render(second, 1, 2, DIFFICULTY, "next");
    const nextLeaf = root.querySelector<HTMLElement>(".scrapbook-leaf")!;
    expect(nextLeaf.classList.contains("scrapbook-leaf--next")).toBe(true);
    expect(nextLeaf.querySelector(".scrapbook-leaf-face--front")?.textContent).toContain(
      "Overgrown Haven",
    );
    expect(nextLeaf.querySelector(".scrapbook-leaf-face--front")?.textContent).not.toContain(
      "Frozen Haven",
    );
    expect(nextLeaf.querySelector(".scrapbook-leaf-face--back")?.textContent).toContain(
      "Frozen Haven",
    );
    const clonedContinue = nextLeaf.querySelector<HTMLButtonElement>(
      ".scrapbook-leaf-face--front .btn-start",
    );
    expect(clonedContinue?.textContent).toBe("Continue Voyage");
    // Clones stay inert/keyboard-skipped without taking on disabled styling.
    expect(clonedContinue?.disabled).toBe(false);
    expect(clonedContinue?.tabIndex).toBe(-1);
    const nextHold = root.querySelector<HTMLElement>(".scrapbook-hold")!;
    expect(nextHold.classList.contains("scrapbook-hold--left")).toBe(true);
    expect(nextHold.textContent).toContain("Overgrown Haven");
    expect(nextHold.textContent).not.toContain("Frozen Haven");

    scrapbook.render(first, 0, 2, DIFFICULTY, "prev");
    const prevLeaf = root.querySelector<HTMLElement>(".scrapbook-leaf")!;
    expect(prevLeaf.classList.contains("scrapbook-leaf--prev")).toBe(true);
    expect(prevLeaf.querySelector(".scrapbook-leaf-face--front")?.textContent).toContain(
      "Frozen Haven",
    );
    expect(prevLeaf.querySelector(".scrapbook-leaf-face--front")?.textContent).not.toContain(
      "Overgrown Haven",
    );
    expect(prevLeaf.querySelector(".scrapbook-leaf-face--back")?.textContent).toContain(
      "Overgrown Haven",
    );
    const prevHold = root.querySelector<HTMLElement>(".scrapbook-hold")!;
    expect(prevHold.classList.contains("scrapbook-hold--right")).toBe(true);
    expect(prevHold.textContent).toContain("Frozen Haven");
    expect(prevHold.textContent).not.toContain("Overgrown Haven");
  });

  it("shows waypoint, realm, and difficulty rows and hides close copy on a page", () => {
    const root = makeRoot();
    const scrapbook = createScrapbook(root, TEST_CONTENT);
    scrapbook.render(page(), 0, 1, DIFFICULTY);
    const rows = [...root.querySelectorAll<HTMLElement>("#chapter-ledger [data-row]")].map(
      (row) => [
        row.dataset.row,
        row.querySelector("dt")?.textContent,
        row.querySelector("dd")?.textContent,
      ],
    );
    expect(rows).toEqual([
      ["waypoint", "Waypoint", "Waypoint 5"],
      ["realm", "Realm", "Overgrown Haven"],
      ["difficulty", "Difficulty", "normal"],
    ]);
    const close = root.querySelector<HTMLElement>("#chapter-close")!;
    expect(close.hidden).toBe(true);
    expect(close.textContent).toBe("");

    scrapbook.render(null, 0, 0, DIFFICULTY);
    expect(close.hidden).toBe(false);
    expect(close.textContent).toBe("Finish a Hub-to-Hub Chapter to record the first page.");
  });

  it("paints pending art into the turning leaf's new page", () => {
    const root = makeRoot();
    let resolveArt: ((markup: string) => void) | undefined;
    const art: ScrapbookArt = {
      render(_dimName, callback) {
        resolveArt = callback;
        return "";
      },
    };
    const scrapbook = createScrapbook(root, TEST_CONTENT, art);
    scrapbook.render(page(), 0, 2, DIFFICULTY);
    scrapbook.render(page({ chapter: 2, realm: "Frozen Haven" }), 1, 2, DIFFICULTY, "next");
    const leafHosts = [...root.querySelectorAll<HTMLElement>(".scrapbook-leaf [data-journal-art]")];
    expect(leafHosts).toHaveLength(1);
    expect(leafHosts[0]?.dataset.journalArtRealm).toBe("Frozen Haven");
    expect(leafHosts[0]?.querySelector("img.scrapbook-art-image")).toBeNull();

    resolveArt?.(artMarkup("data:image/svg+xml;base64,PHN2Zy8+"));
    expect(leafHosts[0]?.querySelector("img.scrapbook-art-image")).not.toBeNull();
  });
});
