import { describe, expect, it } from "vitest";

import { assertCanvasPlainDataGraph } from "./boundary-budget.js";

describe("Canvas plain data graph", () => {
  it("bounds recursion depth", () => {
    expect(() =>
      assertCanvasPlainDataGraph(
        { next: { value: true } },
        { label: "fixture", maxDepth: 1 },
      ),
    ).toThrow(
      new RangeError(
        "Canvas data-depth budget exceeded at fixture.next.value; limit is 1",
      ),
    );
  });

  it("rejects cycles but accepts shared acyclic values", () => {
    const shared = { value: 1 };
    expect(() =>
      assertCanvasPlainDataGraph([shared, shared], { label: "fixture" }),
    ).not.toThrow();
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    expect(() =>
      assertCanvasPlainDataGraph(cyclic, { label: "fixture" }),
    ).toThrow(/cycles/i);
  });

  it("rejects accessor and sparse data without invoking user code", () => {
    let reads = 0;
    const accessor = Object.defineProperty({}, "privatePayload", {
      enumerable: true,
      get() {
        reads += 1;
        return "secret";
      },
    });
    expect(() =>
      assertCanvasPlainDataGraph(accessor, { label: "fixture" }),
    ).toThrow(/data-only object without accessors/i);
    expect(reads).toBe(0);

    expect(() =>
      assertCanvasPlainDataGraph(new Array(1), { label: "fixture" }),
    ).toThrow(/dense plain data-only array/i);
  });
});
