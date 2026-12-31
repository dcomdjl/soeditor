import { describe, expect, it } from "vitest";
import {
  canvasVectorPaintBounds,
  compileCanvasVectorPaintOperations,
} from "@soeditor/render-kernel";
import type { CanvasVectorPrimitive } from "@soeditor/render-kernel";

import type { Canvas2DContext } from "../context.js";
import { paintCanvasVectorOperations } from "./vector-paint.js";

describe("Canvas vector paint kernel", () => {
  it("compiles and paints normalized path/ellipse primitives without text APIs", () => {
    const primitives: readonly CanvasVectorPrimitive[] = [
      {
        kind: "path",
        commands: [
          { kind: "move-to", x: 0.2, y: 0.5 },
          { kind: "line-to", x: 0.42, y: 0.72 },
          { kind: "line-to", x: 0.8, y: 0.28 },
        ],
        stroke: {
          paint: { kind: "solid", color: "#ffffff" },
          width: 2,
          lineCap: "round",
          lineJoin: "round",
        },
      },
      {
        kind: "ellipse",
        x: 0.3,
        y: 0.3,
        width: 0.4,
        height: 0.4,
        fill: { kind: "solid", color: "#ffffff" },
        opacity: 0.75,
      },
    ];
    const operations = compileCanvasVectorPaintOperations(
      { x: 10, y: 20, width: 20, height: 20 },
      primitives,
    );
    const records: string[] = [];

    paintCanvasVectorOperations(recordingContext(records), operations);

    expect(records).toContain("moveTo:14,30");
    expect(records).toContain("lineTo:18.4,34.4");
    expect(records).toContain("lineTo:26,25.6");
    expect(records).toContain("ellipse:20,30,4,4");
    expect(records).toContain("stroke:#ffffff:2:round:round");
    expect(records).toContain("fill:#ffffff:0.75");
    expect(Object.isFrozen(operations)).toBe(true);
    expect(Object.isFrozen(operations[0]?.primitive)).toBe(true);
    expect(
      Object.isFrozen(
        operations[0]?.primitive.kind === "path"
          ? operations[0].primitive.commands
          : undefined,
      ),
    ).toBe(true);
    expect("measureText" in recordingContext([])).toBe(false);
    expect("fillText" in recordingContext([])).toBe(false);
  });

  it("includes logical stroke overflow in vector paint bounds", () => {
    expect(
      canvasVectorPaintBounds({ x: 10, y: 20, width: 18, height: 18 }, [
        {
          kind: "path",
          commands: [
            { kind: "move-to", x: 0, y: 0 },
            { kind: "line-to", x: 1, y: 1 },
          ],
          stroke: {
            paint: { kind: "solid", color: "#000000" },
            width: 4,
          },
        },
      ]),
    ).toEqual({ x: 8, y: 18, width: 22, height: 22 });
  });

  it("does not snap fill geometry or curved and non-opted strokes", () => {
    const records: string[] = [];
    const operations = compileCanvasVectorPaintOperations(
      { x: 0.2, y: 0.2, width: 10, height: 10 },
      [
        {
          kind: "path",
          commands: [
            { kind: "move-to", x: 0, y: 0.5 },
            { kind: "line-to", x: 1, y: 0.5 },
          ],
          fill: { kind: "solid", color: "#ffffff" },
          stroke: {
            paint: { kind: "solid", color: "#000000" },
            width: 1,
            rasterAlignment: "device-pixel",
          },
        },
        {
          kind: "path",
          commands: [
            { kind: "move-to", x: 0.1, y: 0.1 },
            {
              kind: "quadratic-curve-to",
              controlX: 0.5,
              controlY: 0.8,
              x: 0.9,
              y: 0.1,
            },
          ],
          stroke: {
            paint: { kind: "solid", color: "#ff0000" },
            width: 1,
            rasterAlignment: "device-pixel",
          },
        },
      ],
    );

    paintCanvasVectorOperations(recordingContext(records), operations, {
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      e: 0.6,
      f: 0.6,
    });

    expect(records).toContain("moveTo:0.2,5.2");
    expect(records).toContain("lineTo:10.2,5.2");
    expect(records).toContain("stroke:#000000:1:butt:miter");
    expect(records).toContain("quadraticCurveTo:5.2,8.2,9.2,1.2");
  });
});

function recordingContext(records: string[]): Canvas2DContext {
  return {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    setTransform() {},
    clearRect() {},
    fillRect() {},
    beginPath() {
      records.push("beginPath");
    },
    moveTo(x, y) {
      records.push(`moveTo:${x},${y}`);
    },
    lineTo(x, y) {
      records.push(`lineTo:${x},${y}`);
    },
    quadraticCurveTo(cpx, cpy, x, y) {
      records.push(`quadraticCurveTo:${cpx},${cpy},${x},${y}`);
    },
    bezierCurveTo() {},
    closePath() {},
    ellipse(x, y, radiusX, radiusY) {
      records.push(`ellipse:${x},${y},${radiusX},${radiusY}`);
    },
    fill() {
      records.push(`fill:${String(this.fillStyle)}:${this.globalAlpha}`);
    },
    stroke() {
      records.push(
        `stroke:${String(this.strokeStyle)}:${this.lineWidth}:${this.lineCap}:${this.lineJoin}`,
      );
    },
    setLineDash() {},
    save() {},
    restore() {},
  };
}
