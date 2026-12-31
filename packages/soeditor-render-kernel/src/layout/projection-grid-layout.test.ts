import { describe, expect, it, vi } from "vitest";
import type {
  CanvasBlockContainer,
  CanvasBlockGrid,
} from "../projection/types.js";
import { layoutCanvasProjectionUnit } from "./projection-layout.js";

function layoutUnit(
  grid: CanvasBlockGrid,
  previous?: Parameters<typeof layoutCanvasProjectionUnit>[2],
) {
  const unexpectedText = (): never => {
    throw new Error("Structural grid must not shape text");
  };
  return layoutCanvasProjectionUnit(
    {
      rootKey: grid.key,
      rootType: grid.blockType,
      projection: grid,
      capabilities: {
        editing: "editable",
        ime: "text",
        readonlyNodeTypes: [],
        imeUnsupportedNodeTypes: [],
      },
      readonlyNodeKeys: [],
      imeUnsupportedNodeKeys: [],
      unsupportedNodes: [],
    },
    {
      contentWidth: 600,
      padding: 0,
      blockGap: 0,
      lineHeight: 20,
      textStyle: { fontFamilies: ["Body"], fontSize: 16 },
      graphicsProvider: { fontRevision: 0, createParagraph: unexpectedText },
      paragraphArtifacts: {
        previousAccepted: null,
        reuse: unexpectedText,
        create: unexpectedText,
      },
    },
    previous,
  );
}

function layoutGrid(grid: CanvasBlockGrid) {
  return layoutUnit(grid).blocks[0]!.grid!;
}

function container(
  key: string,
  children: CanvasBlockContainer["children"],
): CanvasBlockContainer {
  return { kind: "block-container", key, blockType: "container", children };
}

describe("grid projection lookup", () => {
  it("retains only cells with the same source path, projection, typography and tracks", () => {
    const makeGrid = (row = "row", content = "content"): CanvasBlockGrid => ({
      key: "outer",
      kind: "block-grid",
      blockType: "grid",
      rowHeights: [20],
      columnWidths: [120, 120],
      children: [
        container(row, [
          container("a", [{ ...container(content, []), boxStyle: {} }]),
          container("b", [{ ...container("other", []), boxStyle: {} }]),
        ]),
      ],
      cells: ["a", "b"].map((key, column) => ({
        key,
        row: 0,
        column,
        textStyle: { fontSize: 16 },
      })),
    });
    const unit = layoutUnit(makeGrid());
    const retained = vi.fn();
    const previous = {
      unit,
      dirtyNodeKeys: new Set(["b"]),
      retainParagraphResources: retained,
    };
    const old = unit.blocks[0]!.grid!.cells;
    const chrome = makeGrid();
    const changed = layoutUnit(
      {
        ...chrome,
        rowHeights: [60],
        cells: chrome.cells.map((cell) => ({ ...cell, verticalAlign: "end" })),
      },
      previous,
    ).blocks[0]!.grid!;
    expect(changed.cells[0]!.intrinsicBlocks).toBe(old[0]!.intrinsicBlocks);
    expect(changed.cells[1]!.intrinsicBlocks).not.toBe(old[1]!.intrinsicBlocks);
    expect(changed.cells[0]!.source.verticalAlign).toBe("end");
    expect(changed.cells[0]!.rect.height).toBe(60);
    expect(retained).toHaveBeenCalledExactlyOnceWith(old[0]!.intrinsicBlocks);
    retained.mockClear();
    for (const grid of [
      makeGrid("different-row"),
      makeGrid("row", "different-content"),
      { ...makeGrid(), columnWidths: [100, 140] },
      { ...makeGrid(), cellPadding: 4 },
      { ...makeGrid(), lineHeight: 28 },
      {
        ...makeGrid(),
        cells: chrome.cells.map((cell) => ({
          ...cell,
          textStyle: { fontSize: 18 },
        })),
      },
    ]) {
      const result = layoutUnit(grid, previous).blocks[0]!.grid!;
      expect(result.cells[0]!.intrinsicBlocks).not.toBe(
        old[0]!.intrinsicBlocks,
      );
      expect(result).toEqual(layoutGrid(grid));
    }
    expect(retained).not.toHaveBeenCalled();
  });

  it("never aliases a nested command with a different same-named token", () => {
    const nested = (selectionCommand: { type: string }): CanvasBlockGrid => ({
      key: "nested",
      kind: "block-grid",
      blockType: "grid",
      selectionCommand,
      rowHeights: [20],
      columnWidths: [60],
      children: [
        container("inner", [{ ...container("content", []), boxStyle: {} }]),
      ],
      cells: [{ key: "inner", row: 0, column: 0 }],
    });
    const outer = (child: CanvasBlockGrid): CanvasBlockGrid => ({
      key: "outer",
      kind: "block-grid",
      blockType: "grid",
      rowHeights: [20],
      columnWidths: [60],
      children: [container("a", [child])],
      cells: [{ key: "a", row: 0, column: 0 }],
    });
    const token = { type: "select" };
    const unit = layoutUnit(outer(nested(token)));
    const previous = {
      unit,
      dirtyNodeKeys: new Set<string>(),
      retainParagraphResources: vi.fn(),
    };
    layoutUnit(outer(nested(token)), previous);
    expect(previous.retainParagraphResources).toHaveBeenCalledTimes(1);
    const replacement = { type: "select" };
    const current = layoutUnit(outer(nested(replacement)), previous);
    const cell = current.blocks[0]!.grid!.cells[0]!;
    expect(cell.intrinsicBlocks[0]!.grid!.selectionCommand).toBe(replacement);
    expect(previous.retainParagraphResources).toHaveBeenCalledTimes(1);
  });

  it("visits the container tree once regardless of cell order", () => {
    let visits = 0;
    const rows = Array.from({ length: 30 }, (_, row) =>
      container(
        `row-${row}`,
        Array.from({ length: 6 }, (_, column) => {
          const key = `${row}-${column}`;
          return {
            ...container(key, [
              { ...container(`content-${key}`, []), boxStyle: {} },
            ]),
            get kind() {
              visits++;
              return "block-container" as const;
            },
          };
        }),
      ),
    );
    const cells = rows
      .flatMap((rowNode, row) =>
        rowNode.children.map(({ key }, column) => ({ key, column, row })),
      )
      .reverse();
    const result = layoutGrid({
      key: "grid",
      kind: "block-grid",
      blockType: "grid",
      columnWidths: [60, 60, 60, 60, 60, 60],
      rowHeights: rows.map(() => 20),
      children: rows,
      cells,
    });
    expect(visits).toBeLessThanOrEqual(cells.length * 2);
    expect(result.cells.map((cell) => cell.intrinsicBlocks[0]?.key)).toEqual(
      cells.map(({ key }) => `content-${key}`),
    );
    expect(
      result.cells[0]!.intrinsicBlocks[0]!.containerPath?.map(({ key }) => key),
    ).toEqual(["grid", "row-29", "29-5"]);
  });

  it("resolves nested minimum widths and keeps cell ownership inside each grid", () => {
    const inner: CanvasBlockGrid = {
      kind: "block-grid",
      key: "nested",
      blockType: "grid",
      columnWidths: [20],
      rowHeights: [20],
      children: [
        container("inner", [
          { ...container("wide", []), boxStyle: {}, width: 120 },
        ]),
      ],
      cells: [{ key: "inner", row: 0, column: 0 }],
    };
    const outer: CanvasBlockGrid = {
      ...inner,
      key: "outer-grid",
      children: [container("outer", [inner])],
      cells: [{ key: "outer", row: 0, column: 0 }],
    };
    const result = layoutGrid(outer);
    expect(result.columnWidths).toEqual([120]);
    const nested = result.cells[0]!.intrinsicBlocks[0]!.grid!;
    expect(
      nested.cells[0]!.intrinsicBlocks[0]!.containerPath?.map(({ key }) => key),
    ).toEqual(["outer-grid", "outer", "nested", "inner"]);
    expect(() => layoutGrid({ ...outer, cells: inner.cells })).toThrow(
      "Canvas block grid outer-grid cell inner has no projected block-container",
    );
  });
});
