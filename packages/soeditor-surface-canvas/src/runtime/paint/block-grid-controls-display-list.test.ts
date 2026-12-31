import { describe, expect, it } from "vitest";
import { createCommand } from "lexical";

import {
  stackBlocks,
  translateBlockLayout,
  compileCanvasPrimitiveDisplayList,
} from "@soeditor/render-kernel";
import type {
  CanvasBlockGridControlsConfig,
  CanvasBlockGridControlsPayload,
  BlockLayout,
  DocumentLayout,
} from "@soeditor/render-kernel";
import {
  createDeterministicBlockLayout,
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";

const CONTROLS = Object.freeze({
  command: createCommand<CanvasBlockGridControlsPayload>(
    "fixture/BLOCK_GRID_CONTROLS_DISPLAY_LIST",
  ),
  railSize: 10,
  railGap: 6,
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

function createFixture(withControls: boolean): DocumentLayout {
  const options = createDeterministicLayoutOptions({
    contentWidth: 200,
    padding: 0,
    lineHeight: 20,
  });
  const source = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "grid",
        text: "",
        options,
      }),
    ],
    options,
  );
  const first = createDeterministicBlockLayout({
    key: "cell-a:text",
    text: "A",
    options: createDeterministicLayoutOptions({
      contentWidth: 80,
      padding: 0,
      lineHeight: 20,
    }),
  });
  const second = translateBlockLayout(
    createDeterministicBlockLayout({
      key: "cell-b:text",
      text: "B",
      options: createDeterministicLayoutOptions({
        contentWidth: 120,
        padding: 0,
        lineHeight: 20,
      }),
    }),
    80,
    0,
  );
  const block = Object.freeze({
    ...source.blocks[0]!,
    grid: Object.freeze({
      width: 200,
      height: 40,
      columnOffsets: Object.freeze([0, 80, 200]),
      rowOffsets: Object.freeze([0, 40]),
      cells: Object.freeze([
        cell("cell-a", 0, { x: 0, y: 0, width: 80, height: 40 }, first),
        cell("cell-b", 1, { x: 80, y: 0, width: 120, height: 40 }, second),
      ]),
      ...(withControls ? { controls: CONTROLS } : {}),
    }),
  }) satisfies BlockLayout;
  return Object.freeze({
    ...source,
    blocks: Object.freeze([block]),
    width: 200,
    height: 40,
  });
}

function cell(
  key: string,
  column: number,
  rect: Readonly<{ x: number; y: number; width: number; height: number }>,
  block: BlockLayout,
) {
  return Object.freeze({
    source: Object.freeze({ key, row: 0, column }),
    rect: Object.freeze({ ...rect }),
    contentRect: Object.freeze({ ...rect }),
    blocks: Object.freeze([block]),
  });
}

function compile(layout: DocumentLayout) {
  return compileCanvasPrimitiveDisplayList({
    layout,
    cssWidth: 240,
    cssHeight: 100,
    dpr: 1,
    zoom: 1,
    color: "#111827",
    background: "#ffffff",
    caret: null,
    selection: null,
    showCaret: false,
    pass: "overlay",
  });
}

describe("block-grid controls display list", () => {
  it("keeps native-DOM controls out of the authoritative Canvas display list", () => {
    expect(compile(createFixture(true)).commands).toEqual([]);
  });

  it("emits no controls overlay when the grid did not project the optional capability", () => {
    expect(compile(createFixture(false)).commands).toEqual([]);
  });
});
