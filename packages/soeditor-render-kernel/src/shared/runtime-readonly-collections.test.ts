import { describe, expect, it, vi } from "vitest";

import {
  snapshotReadonlyMap,
  snapshotReadonlySet,
} from "./runtime-readonly-collections.js";

describe("runtime-readonly collection snapshots", () => {
  it("owns map entries without exposing JavaScript mutators", () => {
    const source = new Map([["before", 1]]);
    const snapshot = snapshotReadonlyMap(source);

    source.set("after", 2);

    expect([...snapshot]).toEqual([["before", 1]]);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect((snapshot as unknown as { set?: unknown }).set).toBeUndefined();
    expect(() =>
      (
        snapshot as unknown as {
          set(key: string, value: number): void;
        }
      ).set("mutated", 3),
    ).toThrow(TypeError);
  });

  it("preserves ReadonlyMap forEach callback semantics", () => {
    const snapshot = snapshotReadonlyMap([["key", 7]]);
    const thisArg = Object.freeze({ id: "receiver" });
    const callback = vi.fn(function (
      this: typeof thisArg,
      value: number,
      key: string,
      map: ReadonlyMap<string, number>,
    ) {
      expect(this).toBe(thisArg);
      expect(map).toBe(snapshot);
      expect([key, value]).toEqual(["key", 7]);
    });

    snapshot.forEach(callback, thisArg);

    expect(callback).toHaveBeenCalledOnce();
  });

  it("owns set values without exposing JavaScript mutators", () => {
    const source = new Set(["before"]);
    const snapshot = snapshotReadonlySet(source);

    source.add("after");

    expect([...snapshot]).toEqual(["before"]);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect((snapshot as unknown as { add?: unknown }).add).toBeUndefined();
    expect(() =>
      (snapshot as unknown as { add(value: string): void }).add("mutated"),
    ).toThrow(TypeError);
  });
});
