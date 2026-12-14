import { describe, expect, it } from "vitest";

/** Every src module's source text, loaded eagerly by Vite. */
const SOURCES = import.meta.glob("../src/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Any way a src module could still name the retired GAME_DATA singleton. */
const GAME_DATA_BOUNDARY = [
  /import\s+(?:type\s+)?\{[^}]*\bGAME_DATA\b[^}]*\}\s*from/,
  /export\s+(?:type\s+)?\{[^}]*\bGAME_DATA\b[^}]*\}/,
  /export\s+(?:const|let|var|function|class|interface|type|enum)\s+GAME_DATA\b/,
];

describe("GAME_DATA boundary", () => {
  it("is neither imported nor exported in src", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([, source]) => GAME_DATA_BOUNDARY.some((pattern) => pattern.test(source)))
      .map(([file]) => file.replace(/^\.\.\/src\//, ""));

    expect(offenders).toEqual([]);
  });
});
