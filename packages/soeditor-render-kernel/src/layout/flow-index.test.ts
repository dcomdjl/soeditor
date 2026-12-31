import { describe, expect, it } from "vitest";

import { createBlockFlowIndex } from "./flow-index.js";
import type { BlockLayout } from "./types.js";

function block(key: string, y: number, height: number): BlockLayout {
  return {
    key,
    box: {
      marginBox: { x: 0, y, width: 100, height },
    },
  } as unknown as BlockLayout;
}

describe("createBlockFlowIndex", () => {
  it("returns a runtime-readonly key index", () => {
    const index = createBlockFlowIndex([
      block("first", 0, 20),
      block("second", 20, 30),
    ]);

    expect([...index.indexByKey]).toEqual([
      ["first", 0],
      ["second", 1],
    ]);
    expect(
      (index.indexByKey as unknown as { set?: unknown }).set,
    ).toBeUndefined();
    expect(() =>
      (
        index.indexByKey as unknown as {
          set(key: string, value: number): void;
        }
      ).set("third", 2),
    ).toThrow(TypeError);
    expect(index.indexByKey.has("third")).toBe(false);
  });
});
