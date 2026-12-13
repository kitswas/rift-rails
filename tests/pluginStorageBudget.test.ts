import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fitHostStorage } from "../src/game/pluginStorageBudget";
import { PLUGIN_STORAGE_BUDGET } from "../src/game/policy";

const { maxKeyChars, maxValueBytes, maxKeysPerPlugin, maxBytesPerPlugin, maxBytesAll } =
  PLUGIN_STORAGE_BUDGET;

function jsonSize(value: unknown): number {
  return JSON.stringify(value)?.length ?? 0;
}

function bagBytes(bag: Record<string, unknown>): number {
  return Object.values(bag).reduce<number>((sum, value) => sum + jsonSize(value), 0);
}

describe("fitHostStorage key budgets", () => {
  it("keeps at most maxKeysPerPlugin keys", () => {
    const exact = Object.fromEntries(
      Array.from({ length: maxKeysPerPlugin }, (_, i) => [`key-${i}`, i]),
    );
    const over = Object.fromEntries(
      Array.from({ length: maxKeysPerPlugin + 1 }, (_, i) => [`key-${i}`, i]),
    );

    const exactFit = fitHostStorage({ p: exact });
    expect(Object.keys(exactFit.storage["p"] ?? {})).toHaveLength(maxKeysPerPlugin);
    expect(exactFit.dropped).toBe(false);

    const overFit = fitHostStorage({ p: over });
    expect(Object.keys(overFit.storage["p"] ?? {})).toHaveLength(maxKeysPerPlugin);
    expect(overFit.dropped).toBe(true);
  });

  it("drops empty and oversized keys but keeps the boundary length", () => {
    const atLimit = "k".repeat(maxKeyChars);
    const overLimit = "k".repeat(maxKeyChars + 1);
    const { storage, dropped } = fitHostStorage({
      p: { [atLimit]: 1, [overLimit]: 2, "": 3 },
    });
    expect(storage["p"]).toEqual({ [atLimit]: 1 });
    expect(dropped).toBe(true);
  });

  it("drops empty and oversized plugin ids but keeps the boundary length", () => {
    const atLimit = "p".repeat(maxKeyChars);
    const overLimit = "p".repeat(maxKeyChars + 1);
    const { storage, dropped } = fitHostStorage({
      [atLimit]: { a: 1 },
      [overLimit]: { b: 2 },
      "": { c: 3 },
    });
    expect(Object.keys(storage)).toEqual([atLimit]);
    expect(dropped).toBe(true);
  });
});

describe("fitHostStorage byte budgets", () => {
  it("drops a value over maxValueBytes and keeps one at the boundary", () => {
    // JSON adds two quote characters around a string value.
    const atLimit = "x".repeat(maxValueBytes - 2);
    const overLimit = "x".repeat(maxValueBytes - 1);
    const { storage, dropped } = fitHostStorage({ p: { atLimit, overLimit } });
    expect(storage["p"]).toEqual({ atLimit });
    expect(dropped).toBe(true);
  });

  it("stops a bag at maxBytesPerPlugin", () => {
    const chunk = "x".repeat(60 * 1024);
    const { storage, dropped } = fitHostStorage({
      p: { a: chunk, b: chunk, c: chunk, d: chunk, e: chunk },
    });
    const kept = storage["p"] ?? {};
    expect(Object.keys(kept)).toHaveLength(4);
    expect(bagBytes(kept)).toBeLessThanOrEqual(maxBytesPerPlugin);
    expect(dropped).toBe(true);
  });

  it("respects maxBytesAll across plugins", () => {
    const chunk = "x".repeat(60 * 1024);
    const input = Object.fromEntries(
      Array.from({ length: 6 }, (_, i) => [`p${i}`, { a: chunk, b: chunk, c: chunk, d: chunk }]),
    );
    const { storage, dropped } = fitHostStorage(input);
    const total = Object.values(storage).reduce((sum, bag) => sum + bagBytes(bag), 0);
    expect(total).toBeLessThanOrEqual(maxBytesAll);
    expect(Object.keys(storage).length).toBeLessThan(6);
    expect(dropped).toBe(true);
  });
});

describe("fitHostStorage idempotence", () => {
  // Short keys keep fast-check away from prototype-named keys, which the
  // dedicated tests above already cover.
  const storageArb = fc.dictionary(
    fc.string({ maxLength: 8 }),
    fc.dictionary(fc.string({ maxLength: 8 }), fc.jsonValue({ maxDepth: 2 })),
    { maxKeys: 4 },
  );

  it("fit(fit(x)) equals fit(x), and nothing is left to drop", () => {
    fc.assert(
      fc.property(storageArb, (input) => {
        const once = fitHostStorage(input);
        const twice = fitHostStorage(once.storage);
        expect(twice.storage).toEqual(once.storage);
        // "fits" has no standalone predicate; nothing left to drop is it.
        expect(twice.dropped).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
});

describe("fitHostStorage malformed bags and values", () => {
  it("drops non-object bags", () => {
    const input = {
      nullBag: null,
      undefinedBag: undefined,
      arrayBag: [1, 2],
      stringBag: "x",
      numberBag: 7,
    } as unknown as Record<string, Record<string, unknown>>;
    const { storage, dropped } = fitHostStorage(input);
    expect(storage).toEqual({});
    expect(dropped).toBe(true);
  });

  it("drops values that cannot be cloned or serialized", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    const { storage, dropped } = fitHostStorage({
      p: {
        fn: () => 1,
        symbol: Symbol("s"),
        bigint: 1n,
        cyclic,
      },
    });
    expect(storage["p"]).toEqual({});
    expect(dropped).toBe(true);
  });

  it("never throws on hostile JSON shapes", () => {
    const hostile = [
      {},
      JSON.parse('{"__proto__": {"polluted": true}}'),
      { p: JSON.parse('{"__proto__": {"polluted": true}}') },
      { p: { nested: { deep: [1, null] } } },
    ] as Record<string, Record<string, unknown>>[];
    for (const input of hostile) {
      expect(() => fitHostStorage(input)).not.toThrow();
    }
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});

describe("fitHostStorage prototype-named keys", () => {
  it("keeps a bag key named __proto__ as an own property", () => {
    const bag = JSON.parse('{"__proto__": {"kept": true}}') as Record<string, unknown>;
    const { storage, dropped } = fitHostStorage({ p: bag });
    const fittedBag = storage["p"] ?? {};
    expect(Object.hasOwn(fittedBag, "__proto__")).toBe(true);
    expect(fittedBag["__proto__"]).toEqual({ kept: true });
    expect(dropped).toBe(false);
  });

  it("keeps a plugin id named __proto__ as an own property", () => {
    const input = JSON.parse('{"__proto__": {"kept": true}}') as Record<
      string,
      Record<string, unknown>
    >;
    const { storage, dropped } = fitHostStorage(input);
    expect(Object.hasOwn(storage, "__proto__")).toBe(true);
    expect(storage["__proto__"]).toEqual({ kept: true });
    expect(dropped).toBe(false);
  });

  it("does not pollute Object.prototype and returns ordinary objects", () => {
    const input = JSON.parse('{"__proto__": {"__proto__": {"polluted": true}}}') as Record<
      string,
      Record<string, unknown>
    >;
    const { storage } = fitHostStorage(input);
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(Object.getPrototypeOf(storage)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(storage["__proto__"])).toBe(Object.prototype);
  });
});
