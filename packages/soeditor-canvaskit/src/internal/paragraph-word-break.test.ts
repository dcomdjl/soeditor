import { describe, expect, it, vi } from "vitest";
import { TextIndexMap } from "@soeditor/render-kernel";
import type { ParagraphInput, TextStyleSpec } from "@soeditor/render-kernel";
import type { Paragraph } from "canvaskit-wasm";
import {
  browserAsciiPairBreaks,
  compileParagraphBreaks,
  createParagraphGeometry,
} from "./paragraph-word-break.js";

const style: TextStyleSpec = { fontFamilies: ["test"], fontSize: 16 };
const breakAll = { ...style, wordBreak: "break-all" as const };

function compile(text: string, options: Partial<ParagraphInput> = {}) {
  const input = {
    id: "projection",
    text,
    width: 120,
    baseStyle: style,
    runs: [],
    placeholders: [],
    ...options,
  };
  const indexMap = new TextIndexMap(text);
  return {
    original: input,
    indexMap,
    result: compileParagraphBreaks(input, indexMap),
  };
}

describe("private CanvasKit word-break compilation", () => {
  it("retains the original input and index map when no extra opportunities apply", () => {
    for (const options of [
      {},
      { baseStyle: { ...style, wordBreak: "normal" as const } },
    ]) {
      const { original, indexMap, result } = compile("12345", options);
      expect(result.input).toBe(original);
      expect(result.indexMap).toBe(indexMap);
      expect(result.projection).toBeNull();
    }
  });

  it("adds opportunities inside requested words while preserving punctuation and hard breaks", () => {
    const { original, result } = compile("[-12.34] AB\r\nCD\uFFFC", {
      baseStyle: breakAll,
    });
    expect(result.input.text).toBe(
      "[-1\u200b2.\u200b3\u200b4] A\u200bB\r\nC\u200bD\uFFFC",
    );
    expect(original.text).toBe("[-12.34] AB\r\nCD\uFFFC");
    for (let source = 0; source <= original.text.length; source += 1) {
      const projection = result.projection!;
      expect(projection.toSource(projection.toNative(source))).toBe(source);
      expect(projection.toSource(projection.toNative(source, "end"))).toBe(
        source,
      );
    }
  });

  it("uses whole-paragraph graphemes and preserves combining sequences and emoji", () => {
    const { result } = compile("Ae\u0301B👨‍👩‍👧‍👦CD🇨🇳EF", { baseStyle: breakAll });
    expect(result.input.text).toBe("A\u200be\u0301\u200bB👨‍👩‍👧‍👦C\u200bD🇨🇳E\u200bF");
  });

  it("respects normal overrides and translates styled runs and placeholders", () => {
    const { result } = compile("ABCD\uFFFC1234", {
      baseStyle: breakAll,
      runs: [{ start: 2, end: 4, style }],
      placeholders: [{ id: "atom", offset: 4, width: 20, height: 20 }],
    });
    expect(result.input.text).toBe("A\u200bBCD\uFFFC1\u200b2\u200b3\u200b4");
    expect(result.input.runs[0]).toMatchObject({ start: 3, end: 5 });
    expect(result.input.placeholders[0]).toMatchObject({ offset: 5 });
  });

  it("continues a word across typography run boundaries without splitting graphemes", () => {
    const { result } = compile("ABe\u0301D", {
      runs: [
        { start: 0, end: 2, style: breakAll },
        { start: 2, end: 5, style: { ...breakAll, fontSize: 20 } },
      ],
    });
    expect(result.input.text).toBe("A\u200bB\u200be\u0301\u200bD");
    expect(result.input.runs.map(({ start, end }) => [start, end])).toEqual([
      [0, 4],
      [4, 8],
    ]);
  });
  it("retains native boundaries for joining scripts and ideographs", () => {
    const { original, result } = compile("السلام कर्मयोग 中文", {
      baseStyle: breakAll,
    });
    expect(result.input).toBe(original);
    expect(result.projection).toBeNull();
  });

  it("treats an explicitly supplied run style as complete rather than inheriting base word-break", () => {
    const { result } = compile("ABCDEFGH", {
      baseStyle: breakAll,
      runs: [{ start: 0, end: 8, style }],
    });
    expect(result.projection).toBeNull();
  });

  it("returns no geometry for a collapsed source range at a synthetic break", () => {
    const { result } = compile("AB", { baseStyle: breakAll });
    const getRectsForRange = vi.fn();
    const geometry = createParagraphGeometry(
      { getRectsForRange } as unknown as Paragraph,
      result.projection,
    );
    expect(geometry.getRectsForRange(1, 1, {} as never, {} as never)).toEqual(
      [],
    );
    expect(getRectsForRange).not.toHaveBeenCalled();
  });
});

describe("browser ASCII line-break alignment", () => {
  const code = (value: string) => value.charCodeAt(0);
  const breaks = (pair: string, beforePrevious = " ") =>
    browserAsciiPairBreaks(
      code(beforePrevious),
      code(pair[0]!),
      code(pair[1]!),
    );

  it("ports the browser ASCII pair rule", () => {
    for (const pair of ["/L", "a/", "0/", "ab", "a.", ".a", ")a", "$1", "-$"])
      expect(breaks(pair), pair).toBe(false);
    for (const pair of ["-a", "?a", ",(", ".[", "!{", "%<", "--"])
      expect(breaks(pair), pair).toBe(true);
    for (const pair of ["-)", "?!", '?"', "a("])
      expect(breaks(pair), pair).toBe(false);
    expect(breaks("-1", "D")).toBe(true);
    expect(breaks("-1", "4")).toBe(true);
    expect(breaks("-1", " ")).toBe(false);
    expect(breaks("-1", "(")).toBe(false);
  });

  it("forbids or allows punctuation pairs explicitly and leaves alphanumeric runs native", () => {
    const { original, result } = compile("10/L ABCD-12 -3 a?b x,(y) word");
    expect(result.input.text).toBe(
      "10⁠/⁠L ABCD⁠-​12 ​-⁠3 a⁠?​b x⁠,​(⁠y⁠) word",
    );
    expect(original.text).toBe("10/L ABCD-12 -3 a?b x,(y) word");
    const projection = result.projection!;
    for (let source = 0; source <= original.text.length; source += 1) {
      expect(projection.toSource(projection.toNative(source))).toBe(source);
      expect(projection.toSource(projection.toNative(source, "end"))).toBe(
        source,
      );
    }
  });

  it("allows a break after spaces where UAX #14 keeps punctuation attached", () => {
    expect(compile("a ) b .5 ( c").result.input.text).toBe("a ​) b ​.⁠5 ​( ​c");
    expect(compile("a b").result.projection).toBeNull();
  });

  it("does not align non-ASCII neighbours or break-all runs", () => {
    expect(compile("×10⁹/中").result.projection).toBeNull();
    expect(
      compile("A/B", { baseStyle: breakAll }).result.projection,
    ).toBeNull();
  });
});
