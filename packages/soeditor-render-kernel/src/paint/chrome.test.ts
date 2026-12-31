import { describe, expect, it } from "vitest";
import {
  canvasChromePaintBounds,
  compileCanvasChromePaintOperations,
} from "./chrome.js";

describe("Canvas chrome textLineMarks compilation", () => {
  const rect = Object.freeze({ x: 10, y: 20, width: 60, height: 18 });

  it("compiles 1, 2, and 3 solid underline and strikethrough marks in foreground phase only", () => {
    const style = Object.freeze({
      textLineMarks: Object.freeze([
        Object.freeze({
          position: "underline" as const,
          count: 1,
          color: "#1d4ed8",
        }),
        Object.freeze({
          position: "line-through" as const,
          count: 2,
          color: "#dc2626",
        }),
      ]),
    });

    expect(
      compileCanvasChromePaintOperations(rect, style, "background"),
    ).toEqual([]);

    const ops = compileCanvasChromePaintOperations(rect, style, "foreground");
    expect(ops).toHaveLength(3);
    expect(ops.every((op) => op.kind === "fill")).toBe(true);

    // 1 underline near the bottom edge
    const [underline, strike1, strike2] = ops;
    expect(underline!.rect).toEqual({ x: 10, y: 37, width: 60, height: 1 });
    expect(underline!.kind === "fill" && underline!.paint).toEqual({
      kind: "solid",
      color: "#1d4ed8",
    });

    // 2 centered strikethrough lines strictly above the underline
    expect(strike1!.rect.y).toBeLessThan(strike2!.rect.y);
    expect(strike2!.rect.y).toBeLessThan(underline!.rect.y);
    expect(strike2!.rect.y - strike1!.rect.y).toBeCloseTo(2.5, 5);
  });

  it("compiles 3 parallel underlines and expands paint bounds to include them", () => {
    const style = Object.freeze({
      textLineMarks: Object.freeze([
        Object.freeze({
          position: "underline" as const,
          count: 3,
          color: "#0f766e",
          thickness: 1,
          gap: 1.5,
        }),
      ]),
    });

    const ops = compileCanvasChromePaintOperations(rect, style, "foreground");
    expect(ops).toHaveLength(3);
    expect(ops.map((op) => op.rect.y)).toEqual([37, 39.5, 42]);

    const bounds = canvasChromePaintBounds(rect, style);
    expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(43);
  });

  it("compiles dashed marks into bounded horizontal dash segments", () => {
    const style = Object.freeze({
      textLineMarks: Object.freeze([
        Object.freeze({
          position: "underline" as const,
          count: 1,
          color: "#7c3aed",
          style: "dashed" as const,
        }),
      ]),
    });

    const ops = compileCanvasChromePaintOperations(rect, style, "foreground");
    expect(ops.length).toBeGreaterThan(1);
    expect(ops[0]!.rect.width).toBe(4);
    expect(ops[1]!.rect.x - ops[0]!.rect.x).toBe(6);
  });
});
