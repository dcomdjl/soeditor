import { describe, expect, it } from "vitest";

import { TextIndexMap } from "./text-index-map.js";

describe("TextIndexMap", () => {
  it("validates UTF-16 boundaries without splitting surrogate pairs", () => {
    const map = new TextIndexMap("A中😀B");
    expect(map.utf16Length).toBe(5);
    for (const offset of [0, 1, 2, 4, 5]) {
      expect(() => map.assertCodePointBoundary(offset)).not.toThrow();
    }
    expect(() => map.assertCodePointBoundary(3)).toThrow(/surrogate pair/);
    for (const offset of [-1, 1.5, 6, NaN, Infinity]) {
      expect(() => map.assertCodePointBoundary(offset)).toThrow(
        /UTF-16 offset/,
      );
    }
  });

  it("accepts empty text and isolated surrogates without inventing pairs", () => {
    expect(() => new TextIndexMap("").assertCodePointBoundary(0)).not.toThrow();
    const map = new TextIndexMap("\ud800x\udc00");
    for (const offset of [0, 1, 2, 3]) {
      expect(() => map.assertCodePointBoundary(offset)).not.toThrow();
    }
  });

  it("uses extended grapheme boundaries for combining and ZWJ sequences", () => {
    const family = "e\u0301👨‍👩‍👧‍👦";
    const map = new TextIndexMap(family);

    expect(map.graphemeBoundaries).toEqual([0, 2, family.length]);
    expect(map.isGraphemeBoundary(1)).toBe(false);
    expect(map.snapToGrapheme(1, "floor")).toBe(0);
    expect(map.snapToGrapheme(1, "ceil")).toBe(2);
    expect(map.snapHit(3, "upstream")).toBe(2);
    expect(map.snapHit(3, "downstream")).toBe(family.length);
  });

  it("normalizes selection ranges outward and rejects reversed ranges", () => {
    const map = new TextIndexMap("e\u0301x");

    expect(map.normalizeRange({ start: 1, end: 2 })).toEqual({
      start: 0,
      end: 2,
    });
    expect(() => map.normalizeRange({ start: 2, end: 1 })).toThrow(
      /must not precede/,
    );
  });

  it("rejects invalid custom grapheme boundaries", () => {
    expect(
      () =>
        new TextIndexMap("😀", {
          segmenter: {
            segment: () => [{ index: 1 }],
          },
        }),
    ).toThrow(/split-surrogate/);
  });
});
