import { describe, expect, it } from "vitest";
import { applyMaterialNoise, materialNoise } from "../src/ui/materialNoise";

describe("material noise", () => {
  it("produces stable values per key and waypoint", () => {
    expect(materialNoise("hud:hull", 1, "cell")).toEqual(materialNoise("hud:hull", 1, "cell"));
    expect(materialNoise("hud:hull", 1, "cell")).not.toEqual(materialNoise("hud:hull", 2, "cell"));
    expect(materialNoise("hud:hull", 1, "cell")).not.toEqual(materialNoise("hud:fuel", 1, "cell"));
  });

  it("keeps every profile subtly off-square and non-zero", () => {
    for (const profile of ["cell", "ticket", "docket", "sheet", "tab"] as const) {
      for (let jump = 0; jump < 8; jump++) {
        const noise = materialNoise(`object-${jump}`, jump, profile);
        expect(Math.abs(noise.tilt)).toBeGreaterThan(0.05);
        expect(Number.isFinite(noise.dx)).toBe(true);
        expect(Number.isFinite(noise.dy)).toBe(true);
        expect(noise.scale).toBeGreaterThan(0.98);
        expect(noise.scale).toBeLessThanOrEqual(1.01);
      }
    }
  });

  it("keeps books upright while preserving offset and size noise", () => {
    for (let jump = 0; jump < 8; jump++) {
      const noise = materialNoise(`book-${jump}`, jump, "book");
      expect(noise.tilt).toBe(0);
      expect(Number.isFinite(noise.dx)).toBe(true);
      expect(Number.isFinite(noise.dy)).toBe(true);
      expect(noise.scale).toBeGreaterThan(0.98);
      expect(noise.scale).toBeLessThanOrEqual(1.01);
    }
    const first = materialNoise("book", 1, "book");
    const second = materialNoise("book", 2, "book");
    expect([first.dx, first.dy, first.scale]).not.toEqual([second.dx, second.dy, second.scale]);
  });

  it("writes paper custom properties and leaves wood boards untouched", () => {
    document.body.innerHTML = `
      <div id="hud-bar"><button class="hud-cell" data-inspect="hull"><span>Hull</span></button>
        <button class="hud-cell" data-inspect="fuel"><span>Fuel</span></button></div>
      <div id="bottom-nav"><button class="nav-tab" id="tab-bridge">Bridge</button></div>
      <button class="outfit-card" data-inspect="module">Modules</button>
      <div id="story-log"></div>
    `;
    applyMaterialNoise(1);
    const cell = document.querySelector<HTMLElement>(".hud-cell")!;
    const wood = document.getElementById("hud-bar")!;
    const firstTilt = cell.style.getPropertyValue("--paper-tilt");
    expect(firstTilt).toMatch(/^-?\d+\.\d+deg$/);
    expect(cell.style.getPropertyValue("--paper-scale")).toMatch(/^0\.\d+$/);
    expect(document.getElementById("story-log")!.style.getPropertyValue("--paper-tilt")).not.toBe(
      "",
    );
    expect(wood.style.getPropertyValue("--paper-tilt")).toBe("");

    applyMaterialNoise(2);
    expect(cell.style.getPropertyValue("--paper-tilt")).not.toBe(firstTilt);
  });
});
