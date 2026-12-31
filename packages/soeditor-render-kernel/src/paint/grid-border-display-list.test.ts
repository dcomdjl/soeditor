import { describe, expect, it } from "vitest";
import {
  compileCollapsedGridBorders,
  type CanvasCollapsedGridBorderCell,
} from "./grid-border-display-list.js";
import type { CanvasNonTextDisplayCommand } from "./target-display-list.js";

function horizontalEdges(
  rows: readonly number[],
  cells: readonly CanvasCollapsedGridBorderCell[],
  columns: readonly number[] = [0, 60, 120],
) {
  const commands: CanvasNonTextDisplayCommand[] = [];
  compileCollapsedGridBorders(columns, rows, 0, 0, cells, commands);
  return commands.filter(
    (command) =>
      command.kind === "fill-rect" &&
      command.rect.height === 1 &&
      command.rect.width > 1,
  );
}

describe("fragmented collapsed grid borders", () => {
  it("paints requested widths and lets an explicit zero-width cell suppress a shared edge", () => {
    const commands: CanvasNonTextDisplayCommand[] = [];
    compileCollapsedGridBorders(
      [0, 60, 120],
      [0, 40],
      0,
      0,
      [
        {
          cell: { source: { row: 0, column: 0 } },
          color: "#111",
          width: 2,
          priority: 0,
        },
        {
          cell: { source: { row: 0, column: 1 } },
          color: "#abc",
          width: 0,
          priority: 1,
        },
      ],
      commands,
    );
    expect(
      commands.filter(
        (command) => command.kind === "fill-rect" && command.rect.x === 60,
      ),
    ).toEqual([]);
    expect(commands).toContainEqual({
      kind: "fill-rect",
      rasterAlignment: "device-pixel",
      rect: { x: 0, y: 0, width: 2, height: 40 },
      color: "#111",
    });
  });

  it("paints one shared cut edge for adjacent cells", () => {
    const edges = horizontalEdges(
      [0, 40],
      [0, 1].map((column) => ({
        cell: {
          source: { row: 0, column },
          rect: { x: column * 60, y: 0, width: 60, height: 40 },
          fragmentPaint: {
            blockStart: "paint" as const,
            blockEnd: "paint" as const,
          },
        },
        color: "#000",
        priority: 0,
      })),
    );
    expect(edges).toEqual([
      {
        kind: "fill-rect",
        rasterAlignment: "device-pixel",
        rect: { x: 0, y: 0, width: 120, height: 1 },
        color: "#000",
      },
      {
        kind: "fill-rect",
        rasterAlignment: "device-pixel",
        rect: { x: 0, y: 39, width: 120, height: 1 },
        color: "#000",
      },
    ]);
  });

  it("honors a suppressed continuation edge", () => {
    const edges = horizontalEdges(
      [0, 40],
      [0, 1].map((column) => ({
        cell: {
          source: { row: 0, column },
          rect: { x: column * 60, y: 0, width: 60, height: 40 },
          fragmentPaint: {
            blockStart: "suppress" as const,
            blockEnd: "source" as const,
          },
        },
        color: "#000",
        priority: 0,
      })),
    );
    expect(edges).toEqual([
      {
        kind: "fill-rect",
        rasterAlignment: "device-pixel",
        rect: { x: 0, y: 39, width: 120, height: 1 },
        color: "#000",
      },
    ]);
  });

  it("collapses repeated-prefix and continued-body borders with the normal color priority", () => {
    const edges = horizontalEdges(
      [0, 20, 60],
      [
        {
          cell: {
            source: { row: 0, column: 0 },
            rect: { x: 0, y: 0, width: 100, height: 20 },
          },
          color: "#red",
          priority: 0,
        },
        {
          cell: {
            source: { row: 1, column: 0 },
            rect: { x: 0, y: 20, width: 100, height: 40 },
            fragmentPaint: { blockStart: "paint", blockEnd: "source" },
          },
          color: "#blue",
          priority: 1,
        },
      ],
      [0, 100],
    );
    expect(
      edges.filter((edge) => edge.kind === "fill-rect" && edge.rect.y === 20),
    ).toEqual([
      {
        kind: "fill-rect",
        rasterAlignment: "device-pixel",
        rect: { x: 0, y: 20, width: 100, height: 1 },
        color: "#blue",
      },
    ]);
  });

  it("keeps a mid-table physical bottom border inside the fragment bounds", () => {
    const edges = horizontalEdges(
      [0, 0, 0, 40, 40, 40],
      [
        {
          cell: {
            source: { row: 2, column: 0 },
            rect: { x: 0, y: 0, width: 100, height: 40 },
            fragmentPaint: { blockStart: "source", blockEnd: "source" },
          },
          color: "#000",
          priority: 0,
        },
      ],
      [0, 100],
    );
    expect(edges.at(-1)).toEqual({
      kind: "fill-rect",
      rasterAlignment: "device-pixel",
      rect: { x: 0, y: 39, width: 100, height: 1 },
      color: "#000",
    });
  });

  it("preserves the inside cut edge of an ordinary clipped source slice", () => {
    const edges = horizontalEdges(
      [0, 80],
      [
        {
          cell: {
            source: { row: 0, column: 0 },
            rect: { x: 0, y: 0, width: 100, height: 40 },
            fragmentPaint: { blockStart: "source", blockEnd: "paint" },
          },
          color: "#000",
          priority: 0,
        },
      ],
      [0, 100],
    );
    expect(edges.at(-1)).toEqual({
      kind: "fill-rect",
      rasterAlignment: "device-pixel",
      rect: { x: 0, y: 39, width: 100, height: 1 },
      color: "#000",
    });
  });

  it("keeps a wide continuation cut border inside its fragment", () => {
    const commands: CanvasNonTextDisplayCommand[] = [];
    compileCollapsedGridBorders(
      [0, 100],
      [0, 80],
      0,
      0,
      [
        {
          cell: {
            source: { row: 0, column: 0 },
            rect: { x: 0, y: 0, width: 100, height: 40 },
            fragmentPaint: { blockStart: "source", blockEnd: "paint" },
          },
          color: "#123456",
          width: 3,
          priority: 1,
        },
      ],
      commands,
    );
    expect(commands).toContainEqual({
      kind: "fill-rect",
      rasterAlignment: "device-pixel",
      rect: { x: 0, y: 37, width: 100, height: 3 },
      color: "#123456",
    });
  });

  it("lets a merged cell override each segment of a shared edge", () => {
    const commands: CanvasNonTextDisplayCommand[] = [];
    compileCollapsedGridBorders(
      [0, 60, 120],
      [0, 40, 80],
      0,
      0,
      [
        {
          cell: { source: { row: 0, column: 0, rowSpan: 2 } },
          color: "#ff0000",
          width: 3,
          priority: 1,
        },
        {
          cell: { source: { row: 0, column: 1 } },
          color: "#000000",
          width: 1,
          priority: 0,
        },
        {
          cell: { source: { row: 1, column: 1 } },
          color: "#000000",
          width: 1,
          priority: 0,
        },
      ],
      commands,
    );
    expect(commands).toContainEqual({
      kind: "fill-rect",
      rasterAlignment: "device-pixel",
      rect: { x: 60, y: 0, width: 3, height: 80 },
      color: "#ff0000",
    });
  });
});
