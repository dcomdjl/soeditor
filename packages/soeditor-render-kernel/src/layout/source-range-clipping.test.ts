import { describe, expect, it } from "vitest";
import { clipSourceRanges } from "./source-range-clipping.js";
import type { BlockSourceRange } from "./types.js";

describe("source range clipping for empty trailing lines", () => {
  it.each([
    {
      key: "line-break",
      type: "element" as const,
      start: 5,
      end: 6,
      sourceStart: 0,
      sourceEnd: 1,
    },
    {
      key: "text",
      type: "text" as const,
      start: 0,
      end: 4,
      sourceStart: 10,
      sourceEnd: 14,
    },
  ])(
    "preserves the declared endpoint of $key on a final empty line",
    (source) => {
      const range: BlockSourceRange = { ...source, mapping: "identity" };
      expect(clipSourceRanges([range], range.end, range.end, true)).toEqual([
        {
          ...range,
          start: range.end,
          end: range.end,
          sourceStart: range.sourceEnd,
          sourceEnd: range.sourceEnd,
        },
      ]);
      expect(clipSourceRanges([range], range.end, range.end, false)).toEqual(
        [],
      );
    },
  );

  it("does not manufacture an endpoint for an interior empty window or change ordinary clipping", () => {
    const range: BlockSourceRange = {
      key: "text",
      type: "text",
      start: 0,
      end: 4,
      sourceStart: 10,
      sourceEnd: 14,
      mapping: "identity",
    };
    expect(clipSourceRanges([range], 2, 2, true)).toEqual([]);
    expect(clipSourceRanges([range], 1, 4, true)).toEqual([
      { ...range, start: 1, sourceStart: 11 },
    ]);
  });
});
