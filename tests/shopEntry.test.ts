import { beforeEach, describe, expect, it } from "vitest";
import { renderShopEntry } from "../src/ui/shopEntry";

function render(entry: Parameters<typeof renderShopEntry>[1]): HTMLButtonElement {
  const button = document.createElement("button");
  renderShopEntry(button, entry);
  return button;
}

describe("renderShopEntry", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("renders the header, name and only the fields that exist", () => {
    const button = render({ kind: "Module", name: "Exoplating", cost: "24 Flux" });
    expect(button.classList.contains("shop-entry")).toBe(true);
    expect(button.querySelector(".shop-kind")?.textContent).toBe("Module");
    expect(button.querySelector(".shop-status")?.textContent).toBe("Open");
    expect(button.querySelector(".shop-name")?.textContent).toBe("Exoplating");
    expect(button.querySelectorAll(".shop-field")).toHaveLength(1);
    expect(button.querySelector(".shop-field-value")?.textContent).toBe("24 Flux");
    expect(button.textContent).not.toContain("Requires");
    expect(button.textContent).not.toContain("Fail");
    expect(button.querySelector(".shop-stamp")).toBeNull();
    expect(button.querySelector(".scene-mark")).toBeNull();
  });

  it("puts the story-scene mark on the title line with a screen-reader suffix", () => {
    const button = render({ kind: "Contract", name: "Supply Delivery", scene: true });
    const mark = button.querySelector(".shop-name-row .scene-mark");
    expect(mark?.textContent).toBe("!");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.nextElementSibling?.className).toBe("shop-name");
    expect(button.querySelector(".shop-name")?.textContent).toBe("Supply Delivery");
    expect(button.querySelector(".shop-name-row .visually-hidden")?.textContent).toContain(
      "story scene",
    );
  });

  it("shows odds in the header and hides the impossible fail branch", () => {
    const certain = render({ kind: "Wilds", name: "Engage", odds: 100, fails: [] });
    expect(certain.querySelector(".shop-status")?.textContent).toBe("100% WIN");

    const risky = render({ kind: "Wilds", name: "Engage", odds: 60, fails: ["-4 Hull"] });
    expect(risky.querySelector(".shop-status")?.textContent).toBe("60% WIN");
    expect(risky.textContent).toContain("Fail");
    expect(risky.textContent).toContain("-4 Hull");
  });

  it("lists requirements when present and marks a locked entry", () => {
    const button = render({
      kind: "Contract",
      name: "VIP Escort",
      cost: "5 Fuel",
      gains: ["+4 Flux"],
      requires: ["Rep 2"],
      status: "Locked",
      locked: true,
    });
    expect(button.textContent).toContain("Requires");
    expect(button.textContent).toContain("Rep 2");
    expect(button.querySelector(".shop-status")?.textContent).toBe("Locked");
    expect(button.querySelector(".shop-stamp")?.textContent).toBe("Locked");
  });

  it("shows a free route with its stop count in the header", () => {
    const button = render({
      kind: "Route · 4 stops",
      name: "The Old Supply Line",
      cost: "Free",
      gains: ["+8 Flux", "+1 Rep"],
    });
    expect(button.querySelector(".shop-kind")?.textContent).toBe("Route · 4 stops");
    expect(button.querySelector(".shop-status")?.textContent).toBe("Open");
    expect(button.textContent).toContain("Free");
    expect(button.textContent).toContain("+8 Flux");
  });
});
