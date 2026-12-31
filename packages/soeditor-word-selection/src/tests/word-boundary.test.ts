import { describe, expect, it } from "vitest";
import { resolveWordBoundary } from "../model/word-boundary.js";

function sliceWord(
  text: string,
  offset: number,
  affinity: "upstream" | "downstream" = "downstream",
  options?: { locale?: string; selectTrailingWhitespace?: boolean },
): { text: string; start: number; end: number; kind: string } | null {
  const result = resolveWordBoundary(text, offset, affinity, options);
  if (result === null) return null;
  return {
    text: text.slice(result.start, result.end),
    start: result.start,
    end: result.end,
    kind: result.kind,
  };
}

describe("resolveWordBoundary (Google Docs semantics)", () => {
  it("returns null for empty text", () => {
    expect(resolveWordBoundary("", 0)).toBeNull();
  });

  it("selects English words without trailing whitespace by default", () => {
    expect(sliceWord("Hello world today", 2)).toEqual({
      text: "Hello",
      start: 0,
      end: 5,
      kind: "word",
    });
    expect(sliceWord("Hello world today", 8)).toEqual({
      text: "world",
      start: 6,
      end: 11,
      kind: "word",
    });
  });

  it("can optionally include one trailing horizontal space when configured", () => {
    expect(
      sliceWord("Hello world", 2, "downstream", {
        selectTrailingWhitespace: true,
      }),
    ).toEqual({
      text: "Hello ",
      start: 0,
      end: 6,
      kind: "word",
    });
  });

  it("keeps contractions, underscore identifiers, and numeric tokens intact", () => {
    expect(sliceWord("I don't mind", 4)).toEqual({
      text: "don't",
      start: 2,
      end: 7,
      kind: "word",
    });
    expect(sliceWord("call foo_bar_baz now", 9)).toEqual({
      text: "foo_bar_baz",
      start: 5,
      end: 16,
      kind: "word",
    });
    expect(sliceWord("pi is 3.14 and 1,000", 8)).toEqual({
      text: "3.14",
      start: 6,
      end: 10,
      kind: "word",
    });
    expect(sliceWord("pi is 3.14 and 1,000", 17)).toEqual({
      text: "1,000",
      start: 15,
      end: 20,
      kind: "word",
    });
  });

  it("prefers the adjacent word over whitespace on a word/space boundary", () => {
    // Offset 5 is right between "Hello" and " ".
    expect(sliceWord("Hello world", 5, "downstream")).toEqual({
      text: "Hello",
      start: 0,
      end: 5,
      kind: "word",
    });
    expect(sliceWord("Hello world", 5, "upstream")).toEqual({
      text: "Hello",
      start: 0,
      end: 5,
      kind: "word",
    });
    // Offset 6 is right between " " and "world".
    expect(sliceWord("Hello world", 6, "upstream")).toEqual({
      text: "world",
      start: 6,
      end: 11,
      kind: "word",
    });
  });

  it("respects affinity on word/punctuation boundaries", () => {
    // "Hello, world": offset 5 is between "Hello" and ",".
    expect(sliceWord("Hello, world", 5, "upstream")).toEqual({
      text: "Hello",
      start: 0,
      end: 5,
      kind: "word",
    });
    expect(sliceWord("Hello, world", 5, "downstream")).toEqual({
      text: ",",
      start: 5,
      end: 6,
      kind: "punctuation",
    });
  });

  it("merges contiguous whitespace when clicking inside whitespace", () => {
    expect(sliceWord("Hello   world", 6, "downstream")).toEqual({
      text: "   ",
      start: 5,
      end: 8,
      kind: "whitespace",
    });
  });

  it("selects the final segment when double-clicking at the end of a run", () => {
    expect(sliceWord("Hello world", 11, "upstream")).toEqual({
      text: "world",
      start: 6,
      end: 11,
      kind: "word",
    });
    expect(sliceWord("Hello world", 100, "downstream")).toEqual({
      text: "world",
      start: 6,
      end: 11,
      kind: "word",
    });
  });

  it("segments CJK and mixed Latin/CJK text consistently", () => {
    const mixed = "Hello世界123";
    expect(sliceWord(mixed, 2, "downstream", { locale: "zh-CN" })).toEqual({
      text: "Hello",
      start: 0,
      end: 5,
      kind: "word",
    });
    expect(sliceWord(mixed, 6, "downstream", { locale: "zh-CN" })).toEqual({
      text: "世界",
      start: 5,
      end: 7,
      kind: "word",
    });
    expect(sliceWord(mixed, 8, "downstream", { locale: "zh-CN" })).toEqual({
      text: "123",
      start: 7,
      end: 10,
      kind: "word",
    });
  });
});
