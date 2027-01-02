import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoryJournalEntry } from "../src/game/storyline";
import { renderLibraryStorylines } from "../src/ui/libraryDialog";

function entry(overrides: Partial<StoryJournalEntry> & { storyId: string }): StoryJournalEntry {
  return {
    pluginId: "test-plugin",
    title: "The Keeper's Oath",
    description: "Keeper Halden chooses how to repair the old rail line.",
    status: "active",
    step: "Keeper Halden inspects the splintered tie",
    pendingTrigger: null,
    trace: [],
    ...overrides,
  };
}

function mount(): HTMLDialogElement {
  document.body.innerHTML = `
    <div id="library-story-shelves"></div>
    <div id="story-journal" role="log" aria-live="polite"></div>
    <dialog id="library-dialog">
      <section data-library-panel="turns"><h1 id="library-title-turns">How a Turn Goes</h1></section>
      <section data-library-panel="story" hidden>
        <h1 id="library-title-story" class="library-leaf-title"></h1>
        <p id="library-story-status" class="story-journal-status"></p>
        <p id="library-story-description"></p>
        <p id="library-story-waiting" hidden></p>
        <p id="library-story-step" hidden></p>
        <ol id="library-story-trace" class="story-journal-trace" hidden></ol>
      </section>
    </dialog>`;
  const dialog = document.getElementById("library-dialog") as HTMLDialogElement;
  dialog.showModal = vi.fn(() => {
    dialog.setAttribute("open", "");
  });
  dialog.close = vi.fn(() => {
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new Event("close"));
  });
  return dialog;
}

describe("Library storyline books", () => {
  beforeEach(() => {
    mount();
  });

  it("renders active, complete, and waiting storylines in stable shelf slots", () => {
    const active = entry({ storyId: "active", title: "The Keeper's Oath" });
    const complete = entry({
      storyId: "complete",
      title: "The Unclaimed Crate That Waited Beneath the Depot Sign-Lamp",
      status: "complete",
      step: null,
    });
    const waiting = entry({ storyId: "waiting", status: "waiting", step: null });
    const activeTwo = entry({ storyId: "active-two", title: "Second Watch" });

    renderLibraryStorylines([active, complete, waiting, activeTwo]);

    const shelves = document.querySelectorAll("#library-story-shelves .library-shelf");
    expect(shelves).toHaveLength(2);
    expect(shelves[0]?.querySelectorAll("li")).toHaveLength(3);
    expect(shelves[1]?.querySelectorAll("li")).toHaveLength(1);

    const books = document.querySelectorAll<HTMLButtonElement>(".library-book--story");
    expect(books).toHaveLength(3);
    expect(Array.from(books).map((book) => book.dataset.libraryStory)).toEqual([
      "test-plugin:active",
      "test-plugin:complete",
      "test-plugin:active-two",
    ]);

    const activeBook = books[0]!;
    expect(activeBook.dataset.storyStatus).toBe("active");
    expect(activeBook.getAttribute("aria-label")).toBe("The Keeper's Oath, In progress");
    expect(activeBook.querySelector(".library-book-ribbon")).not.toBeNull();
    expect(activeBook.querySelector(".library-book-wear")).toBeNull();
    expect(activeBook.querySelector(".library-book-latch")).toBeNull();

    const completeBook = books[1]!;
    expect(completeBook.dataset.storyStatus).toBe("complete");
    expect(completeBook.getAttribute("aria-label")).toBe(
      "The Unclaimed Crate That Waited Beneath the Depot Sign-Lamp, Complete",
    );
    expect(completeBook.querySelector(".library-book-ribbon")).toBeNull();
    expect(completeBook.querySelector(".library-book-wear")).toBeNull();
    const latch = completeBook.querySelector(".library-book-latch");
    expect(latch).not.toBeNull();
    expect(latch?.getAttribute("aria-hidden")).toBe("true");
    expect(latch?.textContent).toBe("");
    expect(completeBook.querySelector(".library-book-title")?.textContent).toBe(
      "The Unclaimed Crate That Waited…",
    );
    expect(completeBook.querySelector(".library-book-title")?.classList).toContain(
      "library-book-title--long",
    );

    const ghost = document.querySelector<HTMLElement>(".library-undiscovered");
    expect(ghost).not.toBeNull();
    expect(ghost?.dataset.storyStatus).toBe("waiting");
    expect(ghost?.tagName).toBe("DIV");
    expect(ghost?.querySelector(".library-undiscovered-mark")?.textContent).toBe("?");
    expect(ghost?.querySelector(".visually-hidden")?.textContent).toBe("Waiting for Trigger");
    expect(ghost?.textContent).not.toContain("The Keeper's Oath");
  });

  it("opens a storyline leaf with status, next step, and trace", () => {
    const dialog = document.getElementById("library-dialog") as HTMLDialogElement;
    const active = entry({
      storyId: "active",
      step: "Keeper Halden inspects the splintered tie",
      pendingTrigger: { event: "afterAction", actionId: "res_harvest", success: true },
      trace: [
        {
          nodeId: "keeper-verdict",
          choiceId: "wait-drill",
          actor: "Keeper Halden",
          verb: "drills",
          target: "the splintered tie",
          outcome: "the rail is freed",
          choiceLabel: "Drill the splintered tie",
        },
      ],
    });
    const complete = entry({
      storyId: "complete",
      title: "The Glass Ledger",
      status: "complete",
      step: null,
    });
    renderLibraryStorylines([active, complete], (trigger) =>
      trigger.event === "afterAction" ? "Deep Drill" : "",
    );

    document
      .querySelector<HTMLButtonElement>(
        '.library-book--story[data-library-story="test-plugin:active"]',
      )
      ?.click();
    expect(dialog.showModal).toHaveBeenCalledTimes(1);
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(dialog.getAttribute("aria-labelledby")).toBe("library-title-story");
    expect(document.querySelector<HTMLElement>('[data-library-panel="story"]')?.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('[data-library-panel="turns"]')?.hidden).toBe(true);
    expect(document.getElementById("library-title-story")?.textContent).toBe("The Keeper's Oath");
    expect(document.getElementById("library-story-status")?.textContent).toBe("In progress");
    expect(document.getElementById("library-story-status")?.className).toBe(
      "story-journal-status story-active",
    );
    expect(document.getElementById("library-story-description")?.textContent).toBe(
      "Keeper Halden chooses how to repair the old rail line.",
    );
    expect(document.getElementById("library-story-waiting")?.hidden).toBe(false);
    expect(document.getElementById("library-story-waiting")?.textContent).toBe(
      "Waiting for: Deep Drill",
    );
    expect(document.getElementById("library-story-step")?.hidden).toBe(false);
    expect(document.getElementById("library-story-step")?.textContent).toBe(
      "Next: Keeper Halden inspects the splintered tie",
    );
    expect(document.getElementById("library-story-trace")?.hidden).toBe(false);
    expect(document.querySelectorAll("#library-story-trace li")).toHaveLength(1);
    expect(document.querySelector("#library-story-trace li")?.textContent).toBe(
      "Keeper Halden drills the splintered tie: the rail is freed. Choice: Drill the splintered tie",
    );

    dialog.close();
    document
      .querySelector<HTMLButtonElement>(
        '.library-book--story[data-library-story="test-plugin:complete"]',
      )
      ?.click();
    expect(document.getElementById("library-title-story")?.textContent).toBe("The Glass Ledger");
    expect(document.getElementById("library-story-status")?.textContent).toBe("Complete");
    expect(document.getElementById("library-story-status")?.className).toBe(
      "story-journal-status story-complete",
    );
    expect(document.getElementById("library-story-step")?.hidden).toBe(true);
    expect(document.getElementById("library-story-waiting")?.hidden).toBe(true);
    expect(document.getElementById("library-story-trace")?.hidden).toBe(true);
  });

  it("renders abandoned storylines as closed books with an archived leaf", () => {
    const dialog = document.getElementById("library-dialog") as HTMLDialogElement;
    const abandoned = entry({
      storyId: "abandoned",
      title: "The Keeper's Oath",
      status: "abandoned",
      step: null,
      trace: [
        {
          nodeId: "keeper-verdict",
          choiceId: "wait-drill",
          actor: "Keeper Halden",
          verb: "drills",
          target: "the splintered tie",
          outcome: "the rail is freed",
          choiceLabel: "Drill the splintered tie",
        },
      ],
    });
    renderLibraryStorylines([abandoned]);

    const book = document.querySelector<HTMLButtonElement>(
      '.library-book--story[data-library-story="test-plugin:abandoned"]',
    )!;
    expect(book.dataset.storyStatus).toBe("abandoned");
    expect(book.getAttribute("aria-label")).toBe("The Keeper's Oath, Abandoned");
    expect(book.querySelector(".library-book-ribbon")).toBeNull();
    expect(book.querySelector(".library-book-latch")).toBeNull();
    const wear = book.querySelector(".library-book-wear");
    expect(wear).not.toBeNull();
    expect(wear?.getAttribute("aria-hidden")).toBe("true");
    expect(wear?.textContent).toBe("");

    book.click();
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(document.getElementById("library-story-status")?.textContent).toBe("Abandoned");
    expect(document.getElementById("library-story-status")?.className).toBe(
      "story-journal-status story-abandoned",
    );
    expect(document.getElementById("library-story-waiting")?.hidden).toBe(true);
    expect(document.getElementById("library-story-step")?.hidden).toBe(true);
    expect(document.getElementById("library-story-trace")?.hidden).toBe(false);
    expect(document.querySelectorAll("#library-story-trace li")).toHaveLength(1);
  });

  it("keeps a focused book in place when it completes and announces the change", () => {
    const active = entry({ storyId: "active", title: "The Keeper's Oath" });
    renderLibraryStorylines([active]);
    renderLibraryStorylines([active]);
    const book = document.querySelector<HTMLButtonElement>(
      '.library-book--story[data-library-story="test-plugin:active"]',
    )!;
    book.focus();
    expect(document.activeElement).toBe(book);

    const completed = { ...active, status: "complete" as const, step: null };
    renderLibraryStorylines([completed]);

    const updated = document.querySelector<HTMLButtonElement>(
      '.library-book--story[data-library-story="test-plugin:active"]',
    )!;
    expect(updated).not.toBe(book);
    expect(updated.dataset.storyStatus).toBe("complete");
    expect(updated.getAttribute("aria-label")).toBe("The Keeper's Oath, Complete");
    expect(document.activeElement).toBe(updated);
    expect(document.querySelectorAll(".library-book--story")).toHaveLength(1);
    expect(document.getElementById("story-journal")?.textContent).toBe(
      "The Keeper's Oath: Complete",
    );
  });
});
