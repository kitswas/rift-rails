// @ts-expect-error - @types/node is not installed in this repo (see tests/corvus-tutorial.test.ts)
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("playtest summary", () => {
  it("treats console errors as issues and prints them", () => {
    const source = readFileSync("scripts/playtest/run.mjs", "utf8");
    expect(source).toMatch(/run\.errors\.console\.length\s*>\s*0/);
    expect(source).toMatch(/run \$\{run\.index \+ 1\}: console: \$\{item\}/);
  });

  it("keeps action, verb, chapter, and shop metrics", () => {
    const source = readFileSync("scripts/playtest/run.mjs", "utf8");
    expect(source).toMatch(/chaptersClosed/);
    expect(source).toMatch(/actionClicks/);
    expect(source).toMatch(/distinct encounter verbs/);
    expect(source).toMatch(/burnerFeeds/);
  });

  it("clicks the compass hit circle so Astrolabe routes do not stall", () => {
    const source = readFileSync("scripts/playtest/run.mjs", "utf8");
    expect(source).toMatch(/#nav-vector \.compass-node \.compass-hit/);
  });
});
