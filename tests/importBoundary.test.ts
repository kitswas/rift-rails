import { describe, expect, it } from "vitest";

/** Every src module's source text, loaded eagerly by Vite. */
const SOURCES = import.meta.glob("../src/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** A named import of GAME_DATA, however the import is wrapped across lines. */
const GAME_DATA_IMPORT = /import\s+(?:type\s+)?\{[^}]*\bGAME_DATA\b[^}]*\}\s*from/;

describe("GAME_DATA import boundary", () => {
  it("is imported only by main.ts and data.ts in src", () => {
    const allowed = new Set(["main.ts", "game/data.ts"]);
    const importers = Object.entries(SOURCES)
      .filter(([, source]) => GAME_DATA_IMPORT.test(source))
      .map(([file]) => file.replace(/^\.\.\/src\//, ""));

    expect(importers).toContain("main.ts");
    expect(importers.filter((file) => !allowed.has(file))).toEqual([]);
  });
});
