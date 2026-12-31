import { describe, expect, it } from "vitest";
import { createCommand } from "lexical";

import {
  layoutUnpositionedBlockGrid,
  stackBlocks,
} from "@soeditor/render-kernel";
import type {
  CanvasBlockGridCell,
  CanvasBlockGridControlsConfig,
  CanvasBlockGridControlsPayload,
} from "@soeditor/render-kernel";
import type { BlockGridControlsFocusView } from "../selection/selection-types.js";
import { deriveBlockGridControlsGeometry } from "./block-grid-controls.js";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "./layout.test-support.js";

const CONTROLS_COMMAND = createCommand<CanvasBlockGridControlsPayload>(
  "fixture/BLOCK_GRID_CONTROLS",
);

const CONTROLS = Object.freeze({
  command: CONTROLS_COMMAND,
  railSize: 10,
  railGap: 0,
  addButtonSize: 18,
  dragThreshold: 4,
  reorder: true,
  style: Object.freeze({
    railColor: "#cbd5e1",
    dividerColor: "#94a3b8",
    hoverColor: "rgba(37, 99, 235, 0.16)",
    activeColor: "#bfdbfe",
    activeBorderColor: "#60a5fa",
    dropTargetColor: "#2563eb",
    focusRingColor: "rgba(37, 99, 235, 0.2)",
    buttonBackgroundColor: "#ffffff",
    buttonBorderColor: "#93c5fd",
    buttonForegroundColor: "#2563eb",
  }),
}) satisfies CanvasBlockGridControlsConfig;

const CELL_SOURCES = Object.freeze([
  Object.freeze({
    key: "cell-a",
    row: 0,
    column: 0,
    columnSpan: 2,
  }),
  Object.freeze({ key: "cell-b", row: 0, column: 2 }),
  Object.freeze({ key: "cell-c", row: 1, column: 0 }),
  Object.freeze({ key: "cell-d", row: 1, column: 1 }),
  Object.freeze({ key: "cell-e", row: 1, column: 2 }),
]) satisfies readonly CanvasBlockGridCell[];

function createGridBlock() {
  const options = createDeterministicLayoutOptions({
    contentWidth: 300,
    padding: 0,
    lineHeight: 20,
  });
  const grid = layoutUnpositionedBlockGrid(
    {
      columnWidths: Object.freeze([80, 100, 120]),
      minimumRowHeights: Object.freeze([40, 60]),
      cells: Object.freeze(
        CELL_SOURCES.map((source) =>
          Object.freeze({
            source,
            intrinsicBlocks: Object.freeze([
              createDeterministicUnpositionedBlock({
                key: `${source.key}:text`,
                text: source.key,
                options,
              }),
            ]),
          }),
        ),
      ),
      cellPadding: 0,
      lineHeight: 20,
      controls: CONTROLS,
    },
    options,
  );
  const owner = createDeterministicUnpositionedBlock({
    key: "grid",
    text: "",
    options,
  });
  return stackBlocks([Object.freeze({ ...owner, grid })], options).blocks[0]!;
}

const FOCUS = Object.freeze({
  gridKey: "grid",
  cellKey: "cell-a",
  row: 0,
  column: 0,
  rowSpan: 1,
  columnSpan: 2,
}) satisfies BlockGridControlsFocusView;

const SECOND_ROW_FOCUS = Object.freeze({
  gridKey: "grid",
  cellKey: "cell-c",
  row: 1,
  column: 0,
  rowSpan: 1,
  columnSpan: 1,
}) satisfies BlockGridControlsFocusView;

describe("block-grid controls geometry", () => {
  it("retains the frozen controls contract through intrinsic and stacked layout", () => {
    const block = createGridBlock();

    expect(block.grid?.controls).toBe(CONTROLS);
    expect(block.grid?.columnOffsets).toEqual([0, 80, 180, 300]);
    expect(block.grid?.rowOffsets).toEqual([0, 40, 100]);
  });

  it("derives clipped active spans and append geometry for the DOM overlay", () => {
    const geometry = deriveBlockGridControlsGeometry(createGridBlock(), FOCUS, {
      contentClipRect: { x: 50, y: 10, width: 180, height: 70 },
      chromeClipRect: { x: 0, y: -20, width: 260, height: 140 },
      editable: true,
    });

    expect(geometry).not.toBeNull();
    expect(geometry?.columnRail).toEqual({
      x: 50,
      y: 0,
      width: 180,
      height: 10,
    });
    expect(geometry?.rowRail).toEqual({
      x: 230,
      y: 10,
      width: 10,
      height: 70,
    });
    expect(
      geometry?.segments.map(({ axis, index, cellKey, rect, active }) => ({
        axis,
        index,
        cellKey,
        rect,
        active,
      })),
    ).toEqual([
      {
        axis: "column",
        index: 0,
        cellKey: "cell-a",
        rect: { x: 50, y: 0, width: 30, height: 10 },
        active: true,
      },
      {
        axis: "column",
        index: 1,
        cellKey: "cell-a",
        rect: { x: 80, y: 0, width: 100, height: 10 },
        active: true,
      },
      {
        axis: "column",
        index: 2,
        cellKey: "cell-b",
        rect: { x: 180, y: 0, width: 50, height: 10 },
        active: false,
      },
      {
        axis: "row",
        index: 0,
        cellKey: "cell-a",
        rect: { x: 230, y: 10, width: 10, height: 30 },
        active: true,
      },
      {
        axis: "row",
        index: 1,
        cellKey: "cell-c",
        rect: { x: 230, y: 40, width: 10, height: 40 },
        active: false,
      },
    ]);
    expect(geometry?.appendButtons).toEqual([
      expect.objectContaining({
        kind: "append",
        axis: "column",
        rect: { x: 226, y: -4, width: 18, height: 18 },
      }),
      expect.objectContaining({
        kind: "append",
        axis: "row",
        rect: { x: 226, y: 80, width: 18, height: 18 },
      }),
    ]);
  });

  it("keeps rails in readonly geometry while omitting append buttons", () => {
    const geometry = deriveBlockGridControlsGeometry(createGridBlock(), FOCUS, {
      editable: false,
    });

    expect(geometry?.segments).toHaveLength(5);
    expect(geometry?.appendButtons).toEqual([]);
  });

  it("does not reserve a hidden row append button on non-terminal fragments", () => {
    const geometry = deriveBlockGridControlsGeometry(createGridBlock(), FOCUS, {
      contentClipRect: { x: 50, y: 10, width: 180, height: 70 },
      chromeClipRect: { x: 0, y: -20, width: 260, height: 140 },
      editable: true,
      appendAxes: ["column"],
    });

    expect(geometry?.rowRail).toEqual({
      x: 230,
      y: 10,
      width: 10,
      height: 70,
    });
    expect(
      geometry?.segments.find(
        (segment) => segment.axis === "row" && segment.index === 1,
      )?.rect,
    ).toEqual({ x: 230, y: 40, width: 10, height: 40 });
    expect(geometry?.appendButtons.map((button) => button.axis)).toEqual([
      "column",
    ]);
  });

  it("keeps continuation rails when the terminal clip cannot fit every append button", () => {
    const geometry = deriveBlockGridControlsGeometry(
      createGridBlock(),
      SECOND_ROW_FOCUS,
      {
        contentClipRect: { x: 50, y: 80, width: 180, height: 20 },
        chromeClipRect: { x: 0, y: 60, width: 250, height: 50 },
        editable: true,
        appendAxes: ["column", "row"],
      },
    );

    expect(geometry?.rowRail).toEqual({
      x: 230,
      y: 80,
      width: 10,
      height: 20,
    });
    expect(
      geometry?.segments.find(
        (segment) => segment.axis === "row" && segment.index === 1,
      ),
    ).toEqual(
      expect.objectContaining({
        cellKey: "cell-c",
        rect: { x: 230, y: 80, width: 10, height: 20 },
        active: true,
      }),
    );
    expect(geometry?.appendButtons.map((button) => button.axis)).toEqual([
      "column",
    ]);
  });

  it("fails closed instead of moving controls over grid content when chrome cannot fit", () => {
    const geometry = deriveBlockGridControlsGeometry(createGridBlock(), FOCUS, {
      contentClipRect: { x: 50, y: 10, width: 180, height: 70 },
      chromeClipRect: { x: 0, y: 10, width: 260, height: 110 },
      editable: true,
    });

    expect(geometry).toBeNull();
  });
});
