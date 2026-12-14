import { afterEach, describe, expect, it, vi } from "vitest";
import { configureDevLog, devLog } from "../src/game/devLog";

describe("devLog", () => {
  afterEach(() => {
    configureDevLog({ level: "debug" });
    vi.restoreAllMocks();
  });

  it("suppresses debug below the debug threshold", () => {
    configureDevLog({ level: "info" });
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});

    devLog.debug("plugins:api", "call");

    expect(debug).not.toHaveBeenCalled();
  });

  it("emits debug at the debug threshold", () => {
    configureDevLog({ level: "debug" });
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});

    devLog.debug("plugins:api", "call", { phase: "call" });

    expect(debug).toHaveBeenCalledWith("[rift-rails:plugins:api]", "call", { phase: "call" });
  });
});
