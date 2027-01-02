// Library shelf: native <dialog> owns focus trapping, Escape and stacking.
// The browser restores focus to the chosen book when the dialog closes.
import type { StoryJournalEntry, StoryTrigger } from "../game/storyline";

type StoryStatus = StoryJournalEntry["status"];

interface StoryBookEntry {
  entry: StoryJournalEntry;
  requirement: string;
}

function storyKey(entry: Pick<StoryJournalEntry, "pluginId" | "storyId">): string {
  return `${entry.pluginId}:${entry.storyId}`;
}

function statusLabel(status: StoryStatus): string {
  return status === "complete"
    ? "Complete"
    : status === "abandoned"
      ? "Abandoned"
      : status === "active"
        ? "In progress"
        : "Waiting for Trigger";
}

function libraryDialog(): HTMLDialogElement | null {
  return document.getElementById("library-dialog") as HTMLDialogElement | null;
}

function openPanel(dialog: HTMLDialogElement, panel: HTMLElement): void {
  for (const candidate of dialog.querySelectorAll<HTMLElement>("[data-library-panel]")) {
    candidate.hidden = candidate !== panel;
  }
  const title = panel.querySelector<HTMLElement>(".library-leaf-title");
  if (title?.id) dialog.setAttribute("aria-labelledby", title.id);
  if (!dialog.open) dialog.showModal();
}

export function setupLibraryDialog(): void {
  const dialog = libraryDialog();
  if (!dialog) return;
  const volumes = Array.from(dialog.querySelectorAll<HTMLElement>("[data-library-panel]"));
  const books = Array.from(
    document.querySelectorAll<HTMLButtonElement>(".library-book[data-library-volume]"),
  );
  for (const book of books) {
    book.addEventListener("click", () => {
      const key = book.dataset.libraryVolume;
      const volume = volumes.find((candidate) => candidate.dataset.libraryPanel === key);
      if (volume) openPanel(dialog, volume);
    });
  }
}

const storyEntries = new Map<string, StoryBookEntry>();
let previousStoryStatuses = new Map<string, StoryStatus>();
let storyBaselineReady = false;

function createPlaceholder(): HTMLElement {
  const ghost = document.createElement("div");
  ghost.className = "library-undiscovered";
  ghost.dataset.storyStatus = "waiting";
  const mark = document.createElement("span");
  mark.className = "library-undiscovered-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "?";
  const label = document.createElement("span");
  label.className = "visually-hidden";
  label.textContent = statusLabel("waiting");
  ghost.append(mark, label);
  return ghost;
}

function displayStoryTitle(title: string): string {
  const limit = 36;
  if (title.length <= limit) return title;
  const cut = title.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

function createStoryBook(entry: StoryJournalEntry): HTMLButtonElement {
  const key = storyKey(entry);
  const book = document.createElement("button");
  book.type = "button";
  book.className = "library-book library-book--story";
  book.dataset.libraryStory = key;
  book.dataset.storyStatus = entry.status;
  book.setAttribute("aria-haspopup", "dialog");
  book.setAttribute("aria-controls", "library-dialog");
  book.setAttribute("aria-label", `${entry.title}, ${statusLabel(entry.status)}`);
  book.title = entry.title;

  if (entry.status === "active") {
    const ribbon = document.createElement("span");
    ribbon.className = "library-book-ribbon";
    ribbon.setAttribute("aria-hidden", "true");
    book.appendChild(ribbon);
  }
  const title = document.createElement("span");
  title.className = "library-book-title";
  if (entry.title.length > 28) title.classList.add("library-book-title--long");
  title.textContent = displayStoryTitle(entry.title);
  book.appendChild(title);
  if (entry.status === "complete") {
    const latch = document.createElement("span");
    latch.className = "library-book-latch";
    latch.setAttribute("aria-hidden", "true");
    book.appendChild(latch);
  }
  if (entry.status === "abandoned") {
    const stamp = document.createElement("span");
    stamp.className = "library-book-stamp";
    stamp.setAttribute("aria-hidden", "true");
    stamp.textContent = statusLabel(entry.status);
    book.appendChild(stamp);
  }
  book.addEventListener("click", () => openStoryBook(key));
  return book;
}

function openStoryBook(key: string): void {
  const dialog = libraryDialog();
  const stored = storyEntries.get(key);
  const entry = stored?.entry;
  if (!dialog || !stored || !entry || entry.status === "waiting") return;
  const panel = dialog.querySelector<HTMLElement>('[data-library-panel="story"]');
  const title = panel?.querySelector<HTMLElement>("#library-title-story");
  const status = panel?.querySelector<HTMLElement>("#library-story-status");
  const description = panel?.querySelector<HTMLElement>("#library-story-description");
  const waiting = panel?.querySelector<HTMLElement>("#library-story-waiting");
  const step = panel?.querySelector<HTMLElement>("#library-story-step");
  const trace = panel?.querySelector<HTMLElement>("#library-story-trace");
  if (!panel || !title || !status || !description || !waiting || !step || !trace) {
    return;
  }

  title.textContent = entry.title;
  status.textContent = statusLabel(entry.status);
  status.className = `story-journal-status story-${entry.status}`;
  description.textContent = entry.description;
  waiting.textContent = stored.requirement ? `Waiting for: ${stored.requirement}` : "";
  waiting.hidden = !waiting.textContent;
  step.textContent = entry.step ? `Next: ${entry.step}` : "";
  step.hidden = !entry.step;
  trace.replaceChildren();
  trace.hidden = entry.trace.length === 0;
  for (const item of entry.trace) {
    const row = document.createElement("li");
    row.textContent = `${item.actor} ${item.verb} ${item.target}: ${item.outcome}. Choice: ${item.choiceLabel}`;
    trace.appendChild(row);
  }
  openPanel(dialog, panel);
}

/** Render every registered storyline in stable order; waiting entries are ghost volumes. */
export function renderLibraryStorylines(
  entries: readonly StoryJournalEntry[],
  describePending?: (trigger: StoryTrigger) => string,
): void {
  const host = document.getElementById("library-story-shelves");
  if (!host) return;

  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const focusedKey =
    active?.closest<HTMLButtonElement>(".library-book[data-library-story]")?.dataset.libraryStory ??
    null;

  const nextEntries = new Map<string, StoryJournalEntry>();
  for (const entry of entries) nextEntries.set(storyKey(entry), entry);

  const announcements: string[] = [];
  if (storyBaselineReady) {
    for (const [key, entry] of nextEntries) {
      const previous = previousStoryStatuses.get(key);
      if (entry.status === "waiting" || previous === entry.status) continue;
      announcements.push(`${entry.title}: ${statusLabel(entry.status)}`);
    }
  }
  previousStoryStatuses = new Map([...nextEntries].map(([key, entry]) => [key, entry.status]));
  storyBaselineReady = true;

  storyEntries.clear();
  for (const [key, entry] of nextEntries) {
    const requirement = entry.pendingTrigger ? (describePending?.(entry.pendingTrigger) ?? "") : "";
    storyEntries.set(key, { entry, requirement });
  }

  const shelves: HTMLElement[] = [];
  for (let index = 0; index < entries.length; index += 3) {
    const shelf = document.createElement("ul");
    shelf.className = "library-shelf library-shelf--stories";
    for (const entry of entries.slice(index, index + 3)) {
      const slot = document.createElement("li");
      slot.appendChild(entry.status === "waiting" ? createPlaceholder() : createStoryBook(entry));
      shelf.appendChild(slot);
    }
    shelves.push(shelf);
  }
  host.replaceChildren(...shelves);

  if (focusedKey) {
    const target = Array.from(
      host.querySelectorAll<HTMLButtonElement>(".library-book[data-library-story]"),
    ).find((book) => book.dataset.libraryStory === focusedKey);
    target?.focus({ preventScroll: true });
  }

  if (announcements.length) {
    const log = document.getElementById("story-journal");
    if (log) {
      log.replaceChildren(
        ...announcements.map((text) => {
          const item = document.createElement("p");
          item.textContent = text;
          return item;
        }),
      );
    }
  }
}

/** A terminal wreck closes any open book so it cannot cover the wreck screen. */
export function dismissLibraryDialog(): void {
  const dialog = libraryDialog();
  if (dialog?.open) dialog.close();
}
