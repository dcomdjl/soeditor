import { describe, expect, it } from "vitest";

import {
  canvasColorTokenToRenderColor,
  normalizeCanvasColorToken,
} from "./color-token.js";

describe("normalizeCanvasColorToken", () => {
  it.each([
    [" #AbC ", "#AbC"],
    ["#abcd", "#abcd"],
    ["#112233", "#112233"],
    ["#11223380", "#11223380"],
    [" rgb(17, 34, 51) ", "rgb(17, 34, 51)"],
    ["rgba(17, 34, 51, 0.5)", "rgba(17, 34, 51, 0.5)"],
    [" Navy ", "Navy"],
    [" transparent ", "transparent"],
  ])("accepts and trims %s", (input, expected) => {
    expect(normalizeCanvasColorToken(input)).toBe(expected);
  });

  it.each([
    "hsl(220 80% 50%)",
    "oklch(60% 0.2 250)",
    "rgb(37 99 235 / 20%)",
    "rgb(17, 34, 51, 0.5)",
    "rgba(17, 34, 51)",
    "var(--product-accent)",
    "currentColor",
    "red\n",
    "\tred",
  ])("rejects unsupported or context-dependent token %s", (input) => {
    expect(() => normalizeCanvasColorToken(input)).toThrow(
      /Canvas color token must be hex/i,
    );
  });

  it("shares the exact parser used for backend render colors", () => {
    expect(canvasColorTokenToRenderColor(" rgba(17, 34, 51, 0.5) ")).toEqual({
      red: 17 / 255,
      green: 34 / 255,
      blue: 51 / 255,
      alpha: 0.5,
    });
  });
});
