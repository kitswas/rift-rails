import { beforeEach, describe, expect, it } from "vitest";
import { focusFirstEnabled } from "../src/ui/focus";

describe("focusFirstEnabled", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("skips disabled controls", () => {
    document.body.innerHTML = `
      <div id="box">
        <button disabled>Unavailable</button>
        <button id="ready">Ready</button>
      </div>`;
    expect(focusFirstEnabled(document.getElementById("box"))).toBe(true);
    expect(document.activeElement?.id).toBe("ready");
  });

  it("returns false when the container is empty or missing", () => {
    document.body.innerHTML = `<div id="box"></div>`;
    expect(focusFirstEnabled(document.getElementById("box"))).toBe(false);
    expect(focusFirstEnabled(null)).toBe(false);
  });
});
