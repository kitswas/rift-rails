// Library shelf: native <dialog> owns focus trapping, Escape and stacking.
// The browser restores focus to the chosen book when the dialog closes.
export function setupLibraryDialog(): void {
  const dialog = document.getElementById("library-dialog") as HTMLDialogElement | null;
  if (!dialog) return;
  const books = Array.from(
    document.querySelectorAll<HTMLButtonElement>(".library-book[data-library-volume]"),
  );
  const volumes = Array.from(dialog.querySelectorAll<HTMLElement>("[data-library-panel]"));
  for (const book of books) {
    book.addEventListener("click", () => {
      const key = book.dataset.libraryVolume;
      const volume = volumes.find((candidate) => candidate.dataset.libraryPanel === key);
      const title = volume?.querySelector<HTMLElement>(".library-leaf-title");
      if (!volume || !title?.id) return;
      for (const candidate of volumes) candidate.hidden = candidate !== volume;
      dialog.setAttribute("aria-labelledby", title.id);
      if (!dialog.open) dialog.showModal();
    });
  }
}

/** A terminal wreck closes any open book so it cannot cover the wreck screen. */
export function dismissLibraryDialog(): void {
  const dialog = document.getElementById("library-dialog") as HTMLDialogElement | null;
  if (dialog?.open) dialog.close();
}
