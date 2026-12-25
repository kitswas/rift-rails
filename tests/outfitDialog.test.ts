import { beforeEach, describe, expect, it, vi } from "vitest";
import { chooseOutfitRemoval } from "../src/ui/outfitDialog";

function mountDialog(): HTMLDialogElement {
  document.body.insertAdjacentHTML(
    "beforeend",
    `
    <dialog id="outfit-dialog">
      <h1 id="outfit-dialog-title"></h1>
      <div id="outfit-choices"></div>
      <div class="outfit-actions"><button id="outfit-cancel" type="button"></button></div>
    </dialog>`,
  );
  const dialog = document.getElementById("outfit-dialog") as HTMLDialogElement;
  dialog.showModal = vi.fn(() => {
    dialog.setAttribute("open", "");
  });
  dialog.close = vi.fn(() => {
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new Event("close"));
  });
  return dialog;
}

describe("chooseOutfitRemoval", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("opens on Cancel, not the first destructive candidate", async () => {
    const dialog = mountDialog();
    const pending = chooseOutfitRemoval(dialog, {
      title: "Install Cargo Carrier: choose a carriage to remove",
      candidates: ["Greenhouse", "Passenger Carriage"],
      cancelLabel: "Cancel",
    });
    expect(dialog.showModal).toHaveBeenCalledTimes(1);
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(document.activeElement?.id).toBe("outfit-cancel");
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(dialog.querySelectorAll("#outfit-choices button")).toHaveLength(2);
    expect(dialog.querySelector<HTMLButtonElement>("#outfit-cancel")?.autofocus).toBe(true);

    dialog.querySelector<HTMLButtonElement>("#outfit-cancel")?.click();
    await expect(pending).resolves.toBeNull();
    expect(dialog.hasAttribute("open")).toBe(false);
  });

  it("resolves the picked item and closes without manually restoring focus", async () => {
    const opener = document.createElement("button");
    opener.id = "opener";
    document.body.append(opener);
    opener.focus();
    const focusSpy = vi.spyOn(opener, "focus");
    const dialog = mountDialog();
    const pending = chooseOutfitRemoval(dialog, {
      title: "Module capacity exceeded: choose a module to remove (Greenhouse)",
      candidates: ["Exoplating", "Astrolabe"],
      cancelLabel: "Cancel",
    });
    dialog.querySelector<HTMLButtonElement>("#outfit-choices button")?.click();
    await expect(pending).resolves.toBe("Exoplating");
    expect(dialog.hasAttribute("open")).toBe(false);
    // Native dialog close owns focus restoration; the fallback path never fakes it.
    expect(focusSpy).not.toHaveBeenCalled();
  });
});
