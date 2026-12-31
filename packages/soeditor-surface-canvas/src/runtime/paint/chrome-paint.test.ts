import { describe, expect, it } from "vitest";

import type { Canvas2DContext } from "../context.js";
import {
  canvasChromePaintBounds,
  compileCanvasChromePaintOperations,
} from "@soeditor/render-kernel";
import type { CanvasChromeStyle } from "@soeditor/render-kernel";
import { resolveShadowGeometry } from "./primitive-geometry.js";
import { paintCanvasChromeOperations } from "./chrome-paint.js";

describe("Canvas chrome paint kernel", () => {
  it("keeps the knockout fixed when a rounded caster expands, contracts or collapses", () => {
    const rect = { x: 4, y: 6, width: 100, height: 40 };
    const shadow = (spreadRadius: number) =>
      resolveShadowGeometry({
        kind: "box-shadow",
        rect,
        borderRadius: {
          topLeft: 0,
          topRight: 10,
          bottomRight: 20,
          bottomLeft: 4,
        },
        opacity: 1,
        shadow: {
          offsetX: 2.5,
          offsetY: -3.75,
          blurRadius: 8,
          color: "#2563eb",
          spreadRadius,
        },
      });
    expect(shadow(20)?.clipOut).toEqual({ rect, radii: [0, 10, 20, 4] });
    expect(shadow(20)?.caster.radii.slice(0, 3)).toEqual([0, 27.5, 40]);
    expect(shadow(-5)?.caster).toEqual({
      rect: { x: 9, y: 11, width: 90, height: 30 },
      radii: [0, 5, 15, 0],
    });
    expect(shadow(-20)).toBeNull();
  });

  it("compiles structured chrome into ordered immutable paint operations", () => {
    const style: CanvasChromeStyle = {
      background: { kind: "solid", color: "#ffffff" },
      border: {
        paint: { kind: "solid", color: "#0f172a" },
        width: 1,
        style: "solid",
      },
      borderRadius: 4,
    };

    const background = compileCanvasChromePaintOperations(
      { x: 10, y: 20, width: 80, height: 24 },
      style,
      "background",
    );
    const foreground = compileCanvasChromePaintOperations(
      { x: 10, y: 20, width: 80, height: 24 },
      style,
      "foreground",
    );

    expect(background).toEqual([
      {
        kind: "fill",
        rect: { x: 10, y: 20, width: 80, height: 24 },
        borderRadius: 4,
        paint: { kind: "solid", color: "#ffffff" },
        opacity: 1,
      },
    ]);
    expect(foreground).toEqual([
      {
        kind: "stroke",
        rect: { x: 10, y: 20, width: 80, height: 24 },
        borderRadius: 4,
        stroke: {
          paint: { kind: "solid", color: "#0f172a" },
          width: 1,
          style: "solid",
        },
        opacity: 1,
      },
    ]);
    expect(Object.isFrozen(background)).toBe(true);
    expect(Object.isFrozen(background[0]?.rect)).toBe(true);
    expect(
      Object.isFrozen(
        foreground[0]?.kind === "stroke"
          ? foreground[0].stroke.paint
          : undefined,
      ),
    ).toBe(true);
  });

  it("keeps shadows, gradients, opacity and dashed borders in a paint-only display list", () => {
    const style: CanvasChromeStyle = {
      background: {
        kind: "linear-gradient",
        from: { x: 0, y: 0 },
        to: { x: 1, y: 1 },
        stops: [
          { offset: 0, color: "#2563eb" },
          { offset: 1, color: "#7c3aed" },
        ],
      },
      border: {
        paint: { kind: "solid", color: "#1e293b" },
        width: 2,
        style: "dashed",
      },
      borderRadius: {
        topLeft: 8,
        topRight: 6,
        bottomRight: 4,
        bottomLeft: 2,
      },
      boxShadows: [
        {
          color: "rgba(15, 23, 42, 0.3)",
          offsetX: 2,
          offsetY: 4,
          blurRadius: 8,
          spreadRadius: 1,
        },
      ],
      opacity: 0.75,
    };

    const background = compileCanvasChromePaintOperations(
      { x: 4, y: 6, width: 100, height: 40 },
      style,
      "background",
    );
    const foreground = compileCanvasChromePaintOperations(
      { x: 4, y: 6, width: 100, height: 40 },
      style,
      "foreground",
    );

    expect(background.map((operation) => operation.kind)).toEqual([
      "box-shadow",
      "fill",
    ]);
    expect(foreground.map((operation) => operation.kind)).toEqual(["stroke"]);
    expect(background[1]).toMatchObject({
      opacity: 0.75,
      paint: {
        kind: "linear-gradient",
        stops: [
          { offset: 0, color: "#2563eb" },
          { offset: 1, color: "#7c3aed" },
        ],
      },
    });
    expect(foreground[0]).toMatchObject({
      stroke: { width: 2, style: "dashed" },
    });
    expect(
      Object.isFrozen(
        background[1]?.kind === "fill" ? background[1].paint : undefined,
      ),
    ).toBe(true);
  });

  it("executes gradient fill and dashed stroke without measuring or painting text", () => {
    const records: string[] = [];
    const gradientStops: Array<readonly [number, string]> = [];
    const ctx = recordingContext(records, gradientStops);
    const style: CanvasChromeStyle = {
      background: {
        kind: "linear-gradient",
        from: { x: 0, y: 0.5 },
        to: { x: 1, y: 0.5 },
        stops: [
          { offset: 0, color: "#0ea5e9" },
          { offset: 1, color: "#22c55e" },
        ],
      },
      border: {
        paint: { kind: "solid", color: "#0f172a" },
        width: 2,
        style: "dashed",
      },
      borderRadius: 5,
      opacity: 0.5,
    };
    const rect = { x: 10, y: 20, width: 60, height: 30 };

    paintCanvasChromeOperations(
      ctx,
      compileCanvasChromePaintOperations(rect, style, "background"),
    );
    paintCanvasChromeOperations(
      ctx,
      compileCanvasChromePaintOperations(rect, style, "foreground"),
    );

    expect(records).toContain("gradient:10,35,70,35");
    expect(records).toContain("roundRect:10,20,60,30:5,5,5,5");
    expect(records).toContain("lineDash:6,4");
    expect(records).toContain("stroke");
    expect(gradientStops).toEqual([
      [0, "#0ea5e9"],
      [1, "#22c55e"],
    ]);
    expect("measureText" in ctx).toBe(false);
    expect("fillText" in ctx).toBe(false);
    expect("strokeText" in ctx).toBe(false);
  });

  it("uses the materialized device width for both stroke and dash cadence", () => {
    const records: string[] = [];
    const ctx = recordingContext(records, []);
    paintCanvasChromeOperations(
      ctx,
      compileCanvasChromePaintOperations(
        { x: 4.2, y: 6.2, width: 20, height: 12 },
        {
          border: {
            paint: { kind: "solid", color: "#0f172a" },
            width: 1.2,
            style: "dashed",
            rasterAlignment: "device-pixel",
          },
        },
        "foreground",
      ),
      { a: 2, b: 0, c: 0, d: 2, e: 0.6, f: 0.6 },
    );

    expect(records).toContain("lineDash:3,2");
    expect(records).toContain("strokeWidth:1");
  });

  it("keeps non-opted wider strokes on their native logical path", () => {
    const records: string[] = [];
    paintCanvasChromeOperations(
      recordingContext(records, []),
      compileCanvasChromePaintOperations(
        { x: 4.2, y: 6.2, width: 20, height: 12 },
        {
          border: {
            paint: { kind: "solid", color: "#0f172a" },
            width: 3,
          },
        },
        "foreground",
      ),
      { a: 1.5, b: 0, c: 0, d: 1.5, e: 0.6, f: 0.6 },
    );

    expect(records).toContain("roundRect:5.7,7.7,17,9:0,0,0,0");
    expect(records).toContain("strokeWidth:3");
  });

  it("includes the bounded shadow envelope in paint-only damage bounds", () => {
    expect(
      canvasChromePaintBounds(
        { x: 10, y: 20, width: 80, height: 24 },
        {
          boxShadows: [
            {
              color: "#000000",
              offsetX: 3,
              offsetY: -2,
              blurRadius: 4,
              spreadRadius: 2,
            },
          ],
        },
      ),
    ).toEqual({
      x: -7,
      y: -2,
      width: 120,
      height: 64,
    });
  });
});

function recordingContext(
  records: string[],
  gradientStops: Array<readonly [number, string]>,
): Canvas2DContext {
  const gradient = {
    addColorStop(offset: number, color: string) {
      gradientStops.push([offset, color]);
    },
  } as CanvasGradient;
  return {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    globalAlpha: 1,
    setTransform() {},
    clearRect() {},
    fillRect(x, y, width, height) {
      records.push(`fillRect:${x},${y},${width},${height}`);
    },
    beginPath() {
      records.push("beginPath");
    },
    roundRect(x, y, width, height, radius) {
      const radii = Array.isArray(radius) ? radius : [radius];
      records.push(`roundRect:${x},${y},${width},${height}:${radii.join(",")}`);
    },
    fill() {
      records.push("fill");
    },
    stroke() {
      records.push(`strokeWidth:${this.lineWidth}`);
      records.push("stroke");
    },
    setLineDash(segments) {
      records.push(`lineDash:${segments.join(",")}`);
    },
    createLinearGradient(x0, y0, x1, y1) {
      records.push(`gradient:${x0},${y0},${x1},${y1}`);
      return gradient;
    },
    save() {
      records.push("save");
    },
    restore() {
      records.push("restore");
    },
  };
}
