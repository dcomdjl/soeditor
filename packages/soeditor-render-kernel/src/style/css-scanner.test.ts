import { describe, expect, it } from "vitest";

import {
  findCssTopLevel,
  splitCssTopLevel,
  splitCssTopLevelWhitespace,
} from "./css-scanner.js";
import {
  parseCanvasAbsoluteLength,
  parseCanvasTextShadows,
} from "./css-values.js";

describe("controlled CSS-like scanner", () => {
  it("keeps functions, quoted delimiters and escapes intact", () => {
    expect(
      splitCssTopLevel(
        'color:rgb(1, 2, 3);content:"a;b";custom:fn(a\\;b)',
        ";",
      ),
    ).toEqual(["color:rgb(1, 2, 3)", 'content:"a;b"', "custom:fn(a\\;b)"]);
    expect(
      splitCssTopLevelWhitespace("1px 2px rgba(0, 0, 0, 0.25) fn('a b')"),
    ).toEqual(["1px", "2px", "rgba(0, 0, 0, 0.25)", "fn('a b')"]);
    expect(
      splitCssTopLevelWhitespace(
        '"quoted value" (grouped value) escaped\\ value',
      ),
    ).toEqual(['"quoted value"', "(grouped value)", "escaped\\ value"]);
    expect(findCssTopLevel("color:rgb(1:2:3)", ":")).toBe(5);
  });

  it("rejects unbalanced input instead of silently mis-parsing it", () => {
    expect(() => splitCssTopLevel("rgb(1, 2, 3", ",")).toThrow(/unbalanced/i);
    expect(() => splitCssTopLevel("'unterminated", ",")).toThrow(/unbalanced/i);
    expect(() => splitCssTopLevel("a)", ",")).toThrow(/unbalanced/i);
  });
});

describe("controlled CSS-like values", () => {
  it("normalizes absolute CSS lengths to logical pixels", () => {
    expect(parseCanvasAbsoluteLength("12px")).toBe(12);
    expect(parseCanvasAbsoluteLength("12pt")).toBe(16);
    expect(parseCanvasAbsoluteLength("-1.5px")).toBe(-1.5);
    expect(parseCanvasAbsoluteLength("0")).toBe(0);
    expect(parseCanvasAbsoluteLength("1em")).toBeNull();
    expect(parseCanvasAbsoluteLength("1")).toBeNull();
  });

  it("parses layered text shadows without splitting functional colors", () => {
    expect(
      parseCanvasTextShadows("1px 2px 3px rgba(0, 0, 0, 0.25), #fff -2px 0"),
    ).toEqual([
      {
        color: "rgba(0, 0, 0, 0.25)",
        offsetX: 1,
        offsetY: 2,
        blurRadius: 3,
      },
      {
        color: "#fff",
        offsetX: -2,
        offsetY: 0,
        blurRadius: 0,
      },
    ]);
    expect(parseCanvasTextShadows("0 1px")).toEqual([
      {
        color: "currentColor",
        offsetX: 0,
        offsetY: 1,
        blurRadius: 0,
      },
    ]);
    expect(() => parseCanvasTextShadows("1px red")).toThrow(/unsupported/i);
    expect(() => parseCanvasTextShadows("1px 2px -3px red")).toThrow(
      /unsupported/i,
    );
  });
});
