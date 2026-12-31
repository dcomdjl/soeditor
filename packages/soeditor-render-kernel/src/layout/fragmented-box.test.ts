import { describe, expect, it } from "vitest";

import { createFragmentedBoxPaintSlice } from "./fragmented-box.js";

describe("fragmented box paint ownership", () => {
  it("keeps source chrome canonical and never repeats block padding", () => {
    const sourceRect = Object.freeze({ x: 4, y: 0, width: 80, height: 100 });
    const contentRect = Object.freeze({ x: 10, y: 10, width: 68, height: 80 });
    const first = createFragmentedBoxPaintSlice(
      sourceRect,
      contentRect,
      { x: 0, y: 0, width: 100, height: 40 },
      { blockStart: "paint", blockEnd: "paint" },
    );
    const middle = createFragmentedBoxPaintSlice(
      sourceRect,
      contentRect,
      { x: 0, y: 40, width: 100, height: 20 },
      { blockStart: "paint", blockEnd: "suppress" },
    );
    const last = createFragmentedBoxPaintSlice(
      sourceRect,
      contentRect,
      { x: 0, y: 60, width: 100, height: 40 },
      { blockStart: "suppress", blockEnd: "paint" },
    );

    expect(first).toMatchObject({
      sourceRect,
      fragmentRect: { x: 4, y: 0, width: 80, height: 40 },
      clipRect: { x: 0, y: 0, width: 100, height: 40 },
      contentRect: { x: 10, y: 10, width: 68, height: 30 },
      blockStart: "source",
      blockEnd: "paint",
    });
    expect(middle).toMatchObject({
      sourceRect,
      fragmentRect: { x: 4, y: 40, width: 80, height: 20 },
      clipRect: { x: 0, y: 40, width: 100, height: 20 },
      contentRect: { x: 10, y: 40, width: 68, height: 20 },
      blockStart: "paint",
      blockEnd: "suppress",
    });
    expect(last).toMatchObject({
      sourceRect,
      fragmentRect: { x: 4, y: 60, width: 80, height: 40 },
      clipRect: { x: 0, y: 60, width: 100, height: 40 },
      contentRect: { x: 10, y: 60, width: 68, height: 30 },
      blockStart: "suppress",
      blockEnd: "source",
    });
    expect(first?.sourceRect).toEqual(middle?.sourceRect);
    expect(middle?.sourceRect).toEqual(last?.sourceRect);
    expect(Object.isFrozen(middle)).toBe(true);
    expect(Object.isFrozen(middle?.fragmentRect)).toBe(true);
    expect(Object.isFrozen(middle?.clipRect)).toBe(true);
    expect(Object.isFrozen(middle?.contentRect)).toBe(true);
  });
});
