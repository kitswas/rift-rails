import { describe, expect, it } from "vitest";
import { readRecords, recordVoyage, RECORDS_KEY } from "../src/game/records";
import type { StorageLike } from "../src/game/archive";

function makeStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("voyage records", () => {
  it("starts empty", () => {
    expect(readRecords(makeStorage())).toEqual({ bestWaypoint: 0, voyages: 0 });
  });

  it("keeps the best waypoint and counts every voyage", () => {
    const storage = makeStorage();
    expect(recordVoyage(storage, 14)).toEqual({ bestWaypoint: 14, voyages: 1 });
    expect(recordVoyage(storage, 9)).toEqual({ bestWaypoint: 14, voyages: 2 });
    expect(recordVoyage(storage, 23)).toEqual({ bestWaypoint: 23, voyages: 3 });
    expect(readRecords(storage)).toEqual({ bestWaypoint: 23, voyages: 3 });
  });

  it("floors fractional values: records are whole numbers", () => {
    const storage = makeStorage();
    expect(recordVoyage(storage, 12.9)).toEqual({ bestWaypoint: 12, voyages: 1 });
  });

  it("recovers from malformed or hostile storage", () => {
    const storage = makeStorage();
    storage.map.set(RECORDS_KEY, "{not json");
    expect(readRecords(storage)).toEqual({ bestWaypoint: 0, voyages: 0 });

    storage.map.set(RECORDS_KEY, JSON.stringify({ bestWaypoint: -3, voyages: "many" }));
    expect(readRecords(storage)).toEqual({ bestWaypoint: 0, voyages: 0 });
  });
});
