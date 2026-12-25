// Accessible outfit choice dialog: lists removable item names plus Cancel.
// Native <dialog> owns focus trapping, Escape and top-layer stacking.
export interface OutfitRemovalRequest {
  title: string;
  candidates: readonly string[];
  cancelLabel: string;
}

/** Resolve the picked item name, or null when cancelled/Escape/unavailable. */
export function chooseOutfitRemoval(
  dialog: HTMLDialogElement | null,
  request: OutfitRemovalRequest,
): Promise<string | null> {
  if (!dialog || request.candidates.length === 0) return Promise.resolve(null);
  const title = dialog.querySelector<HTMLElement>("#outfit-dialog-title");
  const list = dialog.querySelector<HTMLElement>("#outfit-choices");
  const cancel = dialog.querySelector<HTMLButtonElement>("#outfit-cancel");
  if (!title || !list || !cancel) return Promise.resolve(null);

  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  return new Promise((resolve) => {
    let settled = false;
    const cleanup = (): void => {
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("close", onClose);
    };
    const finish = (value: string | null): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (dialog.open) dialog.close();
      else dialog.removeAttribute("open");
      if (previousFocus?.isConnected) previousFocus.focus();
      resolve(value);
    };
    const onCancel = (event: Event): void => {
      event.preventDefault();
      finish(null);
    };
    const onClose = (): void => {
      // A close event queued by the previous dialog must not cancel a reopened one.
      if (dialog.open) return;
      finish(null);
    };

    title.textContent = request.title;
    const buttons: HTMLButtonElement[] = [];
    for (const name of request.candidates) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-action outfit-choice";
      button.textContent = name;
      button.addEventListener("click", () => finish(name));
      buttons.push(button);
    }
    const cancelButton = cancel.cloneNode(true) as HTMLButtonElement;
    cancelButton.textContent = request.cancelLabel;
    cancel.replaceWith(cancelButton);
    cancelButton.addEventListener("click", () => finish(null));
    list.replaceChildren(...buttons);
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("close", onClose);

    if (typeof dialog.showModal === "function") {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute("open", "");
      }
    } else {
      dialog.setAttribute("open", "");
    }
    (buttons[0] ?? cancelButton).focus();
  });
}
