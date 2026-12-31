import {
  defineExtension,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import { afterEach, describe, expect, it } from "vitest";
import {
  $applyNodeReplacement,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_CRITICAL,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  CUT_COMMAND,
  PASTE_COMMAND,
  ParagraphNode,
  createCommand,
  type LexicalEditor,
} from "lexical";

import { createCanvasTestEditor as createEditor } from "../testing.js";
import { CanvasSurfaceExtension } from "../extension/canvas-surface-extension.js";
import { defineCanvasNodeAdapter } from "../extension/canvas-node-adapter.js";
import {
  attachTestSurface,
  createCanvasContextRecorder,
  executeCanvasDisplayListForTest,
  layoutEditorStateForTest,
  projectEditorStateForTest,
  type CanvasContextRecorder,
} from "../testing.js";
import {
  findBlockInLayout,
  gridCellForBlockKey,
  gridCellPathForBlockKey,
  outerGridCellForBlockKey,
  hitTestLayout,
} from "@soeditor/render-kernel";
import type {
  BlockLayout,
  DocumentLayout,
  CanvasBlockGridResizePayload,
  CanvasBlockGridSelectionPayload,
} from "@soeditor/render-kernel";
import { applyCompositionDraft } from "./layout/draft-layout.js";
import { createDeterministicLayoutOptions } from "./layout/layout.test-support.js";
import { setRangeSelectionFromBlockOffsets } from "./selection/selection-writer.js";

const WIDTH = 480;
const HEIGHT = 320;
const measureText = (text: string): number => text.length * 8;

const OUTER_GRID_SELECTION_COMMAND =
  createCommand<CanvasBlockGridSelectionPayload>(
    "fixture/OUTER_GRID_SELECTION_COMMAND",
  );
const INNER_GRID_SELECTION_COMMAND =
  createCommand<CanvasBlockGridSelectionPayload>(
    "fixture/INNER_GRID_SELECTION_COMMAND",
  );
const OUTER_GRID_RESIZE_COMMAND = createCommand<CanvasBlockGridResizePayload>(
  "fixture/OUTER_GRID_RESIZE_COMMAND",
);
const INNER_GRID_RESIZE_COMMAND = createCommand<CanvasBlockGridResizePayload>(
  "fixture/INNER_GRID_RESIZE_COMMAND",
);

class FixtureGridNode extends ParagraphNode {
  static getType(): string {
    return "nested-block-grid-fixture";
  }

  static clone(node: FixtureGridNode): FixtureGridNode {
    return new FixtureGridNode(node.getKey());
  }
}

class FixtureGridRowNode extends ParagraphNode {
  static getType(): string {
    return "nested-block-grid-row-fixture";
  }

  static clone(node: FixtureGridRowNode): FixtureGridRowNode {
    return new FixtureGridRowNode(node.getKey());
  }
}

class FixtureGridCellNode extends ParagraphNode {
  static getType(): string {
    return "nested-block-grid-cell-fixture";
  }

  static clone(node: FixtureGridCellNode): FixtureGridCellNode {
    return new FixtureGridCellNode(node.getKey());
  }
}

const FixtureGridExtension = defineExtension({
  name: "fixture/nested-block-grid",
  nodes: [FixtureGridNode, FixtureGridRowNode, FixtureGridCellNode],
});

const FixtureGridRowAdapter = defineCanvasNodeAdapter({
  id: "fixture/NestedBlockGridRow",
  node: FixtureGridRowNode,
  editing: "children",
  project(node, context) {
    return context.blockContainer(node);
  },
});

const FixtureGridCellAdapter = defineCanvasNodeAdapter({
  id: "fixture/NestedBlockGridCell",
  node: FixtureGridCellNode,
  editing: "children",
  project(node, context) {
    return context.blockContainer(node);
  },
});

describe("Canvas nested block-grid scopes", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("expands an enclosing track to contain a nested grid's intrinsic width", () => {
    const fixture = createNestedFixture(cleanups);
    const layout = nestedLayout(fixture.editor);
    const outer = requireBlock(layout, fixture.outerGridKey);
    const inner = requireBlock(layout, fixture.innerGridKey);
    const outerCell = outer.grid!.cells.find(
      (cell) => cell.source.key === fixture.outerFirstCellKey,
    );

    expect(inner.grid!.width).toBe(160);
    expect(outerCell?.contentRect.width).toBeGreaterThanOrEqual(
      inner.grid!.width,
    );
    expect(outer.grid!.columnOffsets).toEqual([0, 160, 240]);
    expect(outer.grid!.width).toBe(240);
  });

  it("shapes cell paragraphs once against the structurally expanded track", () => {
    const fixture = createNestedFixture(
      cleanups,
      false,
      "abcdefghijklmnopqr",
      8,
    );
    const layout = nestedLayout(fixture.editor);
    const outer = requireBlock(layout, fixture.outerGridKey);
    const paragraph = requireBlock(layout, fixture.outerFirstParagraphKey);
    const outerCell = outer.grid!.cells.find(
      (cell) => cell.source.key === fixture.outerFirstCellKey,
    )!;

    expect(outer.grid!.columnOffsets).toEqual([0, 176, 256]);
    expect(outerCell.contentRect.width).toBe(160);
    expect(paragraph.paragraph?.width).toBe(160);
    expect(paragraphInputWidth(paragraph)).toBe(160);
    expect(paragraph.lines.map((line) => line.endOffset)).toEqual([18]);
    expect(outer.grid!.rowOffsets).toEqual([0, 79]);
  });

  it("keeps expanded cell shaping authoritative for an IME draft", () => {
    const fixture = createNestedFixture(
      cleanups,
      false,
      "abcdefghijklmnopqr",
      8,
    );
    const formal = nestedLayout(fixture.editor);
    const draft = applyCompositionDraft(
      formal,
      {
        blockKey: fixture.outerFirstParagraphKey,
        startOffset: 18,
        endOffset: 18,
        preedit: "xyz",
      },
      createDeterministicLayoutOptions({
        contentWidth: formal.contentWidth,
        padding: formal.padding,
        lineHeight: formal.lineHeight,
        blockGap: formal.blockGap,
        textStyle: formal.textStyle,
        measureText,
      }),
    );
    const paragraph = requireBlock(draft, fixture.outerFirstParagraphKey);
    const outer = requireBlock(draft, fixture.outerGridKey);
    const outerCell = outer.grid!.cells.find(
      (cell) => cell.source.key === fixture.outerFirstCellKey,
    )!;

    expect(outer.grid!.columnOffsets).toEqual([0, 176, 256]);
    expect(outerCell.contentRect.width).toBe(160);
    expect(paragraph.paragraph?.width).toBe(160);
    expect(paragraphInputWidth(paragraph)).toBe(160);
    expect(paragraph.lines.map((line) => line.endOffset)).toEqual([20, 21]);
    expect(outer.grid!.rowOffsets).toEqual([0, 99]);
  });

  it("uses the host block gap between nested cell blocks without a trailing gap", () => {
    const fixture = createNestedFixture(cleanups);
    const blockGap = 13;
    const layout = layoutEditorStateForTest(fixture.editor, {
      width: WIDTH,
      padding: 0,
      lineHeight: 20,
      blockGap,
      measureText,
    });
    const outer = requireBlock(layout, fixture.outerGridKey);
    const outerCell = outer.grid!.cells.find(
      (cell) => cell.source.key === fixture.outerFirstCellKey,
    )!;
    const [paragraph, nestedGrid] = outerCell.blocks;

    expect(paragraph?.key).toBe(fixture.outerFirstParagraphKey);
    expect(nestedGrid?.key).toBe(fixture.innerGridKey);
    expect(
      nestedGrid!.box.marginBox.y -
        (paragraph!.box.marginBox.y + paragraph!.box.marginBox.height),
    ).toBe(blockGap);
    expect(nestedGrid!.box.marginBox.y + nestedGrid!.box.marginBox.height).toBe(
      outerCell.rect.y + outerCell.rect.height,
    );
  });

  it("shapes cell text against the real narrow track content width", () => {
    const fixture = createNarrowGridFixture(cleanups);
    const layout = nestedLayout(fixture.editor);
    const grid = requireBlock(layout, fixture.gridKey);
    const paragraph = requireBlock(layout, fixture.paragraphKey);
    const cell = grid.grid!.cells[0]!;

    expect(cell.rect.width).toBe(52);
    expect(cell.contentRect.width).toBe(36);
    expect(paragraph.paragraph?.width).toBe(36);
    expect(paragraph.lines.map((line) => line.endOffset)).toEqual([4, 6]);
  });

  it("paints only the cells owned by a row-group fragment", () => {
    const fixture = createFragmentableFixture(cleanups);
    const layout = nestedLayout(fixture.editor);
    const block = requireBlock(layout, fixture.gridKey);
    const sourceTop = block.box.marginBox.y + block.grid!.rowOffsets[1]!;
    const sourceBottom = block.box.marginBox.y + block.grid!.rowOffsets[2]!;
    const recorder = createCanvasContextRecorder();
    const canvas = document.createElement("canvas");

    expect(block.lines).toHaveLength(0);
    executeCanvasDisplayListForTest(recorder.context, canvas, {
      layout,
      cssWidth: layout.width,
      cssHeight: sourceBottom - sourceTop,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
      sourceRect: {
        x: 0,
        y: sourceTop,
        width: layout.width,
        height: sourceBottom - sourceTop,
      },
      sourceToTargetMatrix: {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: 0,
        f: -sourceTop,
      },
    });

    expect(
      block
        .grid!.cells.filter(
          (cell) =>
            cell.rect.y < sourceBottom &&
            cell.rect.y + cell.rect.height > sourceTop,
        )
        .flatMap((cell) => cell.blocks.map((cellBlock) => cellBlock.text)),
    ).toEqual(["row-b"]);
    expect(
      recorder.records.filter(
        (record) =>
          record.kind === "fillRect" &&
          record.fillStyle === "#94a3b8" &&
          record.height === 1,
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ y: sourceTop }),
        expect.objectContaining({
          y: sourceBottom,
        }),
      ]),
    );
  });

  it("retains an immutable outermost-to-innermost path in tree lookup and hit-test", () => {
    const fixture = createNestedFixture(cleanups);
    const layout = nestedLayout(fixture.editor);
    const innerBlock = requireBlock(layout, fixture.innerSecondParagraphKey);
    const point = pointAtOffset(innerBlock, 1);

    const path = gridCellPathForBlockKey(
      layout,
      fixture.innerSecondParagraphKey,
    );
    expect(path.map((address) => address.gridBlock.key)).toEqual([
      fixture.outerGridKey,
      fixture.innerGridKey,
    ]);
    expect(path.map((address) => address.cell.source.key)).toEqual([
      fixture.outerFirstCellKey,
      fixture.innerSecondCellKey,
    ]);
    expect(Object.isFrozen(path)).toBe(true);
    expect(Object.isFrozen(path[0])).toBe(true);
    expect(gridCellForBlockKey(layout, innerBlock.key)?.gridBlock.key).toBe(
      fixture.innerGridKey,
    );
    expect(
      outerGridCellForBlockKey(layout, innerBlock.key)?.gridBlock.key,
    ).toBe(fixture.outerGridKey);

    const hit = hitTestLayout(layout, point.x, point.y);
    expect(hit?.gridPath.map((address) => address.gridBlock.key)).toEqual([
      fixture.outerGridKey,
      fixture.innerGridKey,
    ]);
    expect(hit?.gridPath.map((address) => address.cell.source.key)).toEqual([
      fixture.outerFirstCellKey,
      fixture.innerSecondCellKey,
    ]);
    expect(Object.isFrozen(hit?.gridPath)).toBe(true);
    expect(hit?.gridPath.at(-1)).toMatchObject({
      gridBlock: { key: fixture.innerGridKey },
      cell: { source: { key: fixture.innerSecondCellKey } },
      grid: { selectionCommand: INNER_GRID_SELECTION_COMMAND },
    });
  });

  it("resolves every resize boundary to the deepest visual grid", () => {
    const fixture = createNestedFixture(cleanups);
    const layout = nestedLayout(fixture.editor);
    const inner = requireBlock(layout, fixture.innerGridKey);
    const grid = inner.grid!;
    const { x: originX, y: originY } = gridOrigin(inner);

    for (const trackIndex of [0, 1]) {
      const hit = hitTestLayout(
        layout,
        originX + grid.columnOffsets[trackIndex + 1]!,
        originY + grid.height / 2,
      );
      expect(hit?.gridResize).toMatchObject({
        gridKey: fixture.innerGridKey,
        axis: "column",
        trackIndex,
        trackSizes: [80, 80],
        minimumSize: 32,
        command: INNER_GRID_RESIZE_COMMAND,
      });
      expect(Object.isFrozen(hit?.gridResize?.trackSizes)).toBe(true);
    }
    expect(
      hitTestLayout(
        layout,
        originX + grid.columnOffsets[1]! - 4,
        originY + grid.height / 2,
      )?.gridResize,
    ).toBeUndefined();

    expect(
      hitTestLayout(
        layout,
        originX + grid.width / 4,
        originY + grid.rowOffsets.at(-1)!,
      )?.gridResize,
    ).toMatchObject({
      gridKey: fixture.innerGridKey,
      axis: "row",
      trackIndex: 0,
      minimumSize: 20,
      command: INNER_GRID_RESIZE_COMMAND,
    });
  });

  it("locks pointer selection to the down scope across nested hits", async () => {
    const fixture = createNestedFixture(cleanups);
    const outerPayloads: CanvasBlockGridSelectionPayload[] = [];
    const innerPayloads: CanvasBlockGridSelectionPayload[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        OUTER_GRID_SELECTION_COMMAND,
        (payload) => {
          outerPayloads.push(payload);
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      fixture.editor.registerCommand(
        INNER_GRID_SELECTION_COMMAND,
        (payload) => {
          innerPayloads.push(payload);
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = nestedLayout(fixture.editor);
    const outerSecond = requireBlock(layout, fixture.outerSecondParagraphKey);
    const innerFirst = requireBlock(layout, fixture.innerFirstParagraphKey);
    const innerSecond = requireBlock(layout, fixture.innerSecondParagraphKey);

    pointer(runtime.canvas, "pointerdown", pointAtOffset(outerSecond, 1), 1);
    pointer(runtime.canvas, "pointermove", pointAtOffset(innerSecond, 1), 1);
    pointer(runtime.canvas, "pointerup", pointAtOffset(innerSecond, 1), 1);
    expect(outerPayloads).toEqual([
      {
        gridKey: fixture.outerGridKey,
        anchorCellKey: fixture.outerSecondCellKey,
        focusCellKey: fixture.outerFirstCellKey,
      },
    ]);
    expect(innerPayloads).toEqual([]);

    outerPayloads.length = 0;
    pointer(runtime.canvas, "pointerdown", pointAtOffset(innerFirst, 1), 2);
    pointer(runtime.canvas, "pointermove", pointAtOffset(outerSecond, 1), 2);
    pointer(runtime.canvas, "pointerup", pointAtOffset(outerSecond, 1), 2);
    expect(outerPayloads).toEqual([]);
    expect(innerPayloads).toEqual([]);
    expectCollapsedTextPoint(fixture.editor, fixture.innerFirstTextKey, 1);

    pointer(runtime.canvas, "pointerdown", pointAtOffset(innerFirst, 1), 3);
    pointer(runtime.canvas, "pointermove", pointAtOffset(innerSecond, 1), 3);
    pointer(runtime.canvas, "pointerup", pointAtOffset(innerSecond, 1), 3);
    expect(innerPayloads).toEqual([
      {
        gridKey: fixture.innerGridKey,
        anchorCellKey: fixture.innerFirstCellKey,
        focusCellKey: fixture.innerSecondCellKey,
      },
    ]);
  });

  it("previews without EditorState mutation and dispatches one final source-space resize", async () => {
    const fixture = createNestedFixture(cleanups);
    const payloads: CanvasBlockGridResizePayload[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        INNER_GRID_RESIZE_COMMAND,
        (payload) => {
          payloads.push(payload);
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const inner = requireBlock(
      nestedLayout(fixture.editor),
      fixture.innerGridKey,
    );
    const grid = inner.grid!;
    const boundary = {
      x: gridOrigin(inner).x + grid.columnOffsets[1]!,
      y: gridOrigin(inner).y + grid.height / 2,
    };
    const state = fixture.editor.getEditorState();

    pointer(runtime.canvas, "pointerdown", boundary, 21);
    pointer(
      runtime.canvas,
      "pointermove",
      { ...boundary, x: boundary.x + 20 },
      21,
    );
    expect(fixture.editor.getEditorState()).toBe(state);
    expect(runtime.canvas.style.cursor).toBe("col-resize");
    pointer(
      runtime.canvas,
      "pointerup",
      { ...boundary, x: boundary.x + 24 },
      21,
    );

    expect(payloads).toEqual([
      {
        gridKey: fixture.innerGridKey,
        axis: "column",
        trackIndex: 0,
        trackSizes: [104, 80],
      },
    ]);
    expect(Object.isFrozen(payloads[0])).toBe(true);
    expect(Object.isFrozen(payloads[0]!.trackSizes)).toBe(true);
  });

  it("keeps a no-movement resize below the explicit minimum as a no-op", async () => {
    const fixture = createBelowMinimumResizeFixture(cleanups);
    const payloads: CanvasBlockGridResizePayload[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        OUTER_GRID_RESIZE_COMMAND,
        (payload) => {
          payloads.push(payload);
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const gridBlock = requireBlock(
      nestedLayout(fixture.editor),
      fixture.gridKey,
    );
    expect(gridBlock.grid?.columnOffsets).toEqual([0, 24, 48]);
    const boundary = {
      x: gridOrigin(gridBlock).x + gridBlock.grid!.columnOffsets[1]!,
      y: gridOrigin(gridBlock).y + gridBlock.grid!.height / 2,
    };

    pointer(runtime.canvas, "pointerdown", boundary, 211);
    pointer(runtime.canvas, "pointerup", boundary, 211);

    expect(payloads).toEqual([]);
  });

  it("caps a nested grid resize at the accepted flow inline size", async () => {
    const fixture = createNestedFixture(cleanups);
    const payloads: CanvasBlockGridResizePayload[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        INNER_GRID_RESIZE_COMMAND,
        (payload) => {
          payloads.push(payload);
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const inner = requireBlock(
      nestedLayout(fixture.editor),
      fixture.innerGridKey,
    );
    const boundary = {
      x: gridOrigin(inner).x + inner.grid!.columnOffsets[1]!,
      y: gridOrigin(inner).y + inner.grid!.height / 2,
    };

    pointer(runtime.canvas, "pointerdown", boundary, 24);
    pointer(
      runtime.canvas,
      "pointerup",
      { ...boundary, x: boundary.x + 1_000 },
      24,
    );

    expect(payloads).toEqual([
      {
        gridKey: fixture.innerGridKey,
        axis: "column",
        trackIndex: 0,
        trackSizes: [WIDTH - 80, 80],
      },
    ]);
  });

  it("does not dispatch a no-op row resize already clamped at its minimum", async () => {
    const fixture = createNestedFixture(cleanups);
    const payloads: CanvasBlockGridResizePayload[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        INNER_GRID_RESIZE_COMMAND,
        (payload) => {
          payloads.push(payload);
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const inner = requireBlock(
      nestedLayout(fixture.editor),
      fixture.innerGridKey,
    );
    const grid = inner.grid!;
    const rowBoundary = {
      x: gridOrigin(inner).x + grid.width / 4,
      // Keep the press in the visible half of the terminal resize handle. The
      // flow extent no longer includes an unrelated trailing block gap.
      y: gridOrigin(inner).y + grid.rowOffsets.at(-1)! - 1,
    };

    pointer(runtime.canvas, "pointerdown", rowBoundary, 22);
    pointer(runtime.canvas, "pointerup", { ...rowBoundary, y: -500 }, 22);
    expect(payloads).toEqual([]);
  });

  it("cancels resize on Escape, readonly, stale geometry, external update, and disposal", async () => {
    const fixture = createNestedFixture(cleanups);
    const payloads: CanvasBlockGridResizePayload[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        INNER_GRID_RESIZE_COMMAND,
        (payload) => {
          payloads.push(payload);
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const inner = requireBlock(
      nestedLayout(fixture.editor),
      fixture.innerGridKey,
    );
    const boundary = {
      x: gridOrigin(inner).x + inner.grid!.columnOffsets[1]!,
      y: gridOrigin(inner).y + inner.grid!.height / 2,
    };
    const move = { ...boundary, x: boundary.x + 20 };

    pointer(runtime.canvas, "pointerdown", boundary, 23);
    pointer(runtime.canvas, "pointermove", move, 23);
    expect(key(runtime.host, "Escape").defaultPrevented).toBe(true);
    pointer(runtime.canvas, "pointerup", move, 23);

    pointer(runtime.canvas, "pointerdown", boundary, 24);
    pointer(runtime.canvas, "pointermove", move, 24);
    fixture.editor.setEditable(false);
    pointer(runtime.canvas, "pointerup", move, 24);
    fixture.editor.setEditable(true);

    pointer(runtime.canvas, "pointerdown", boundary, 25);
    pointer(runtime.canvas, "pointermove", move, 25);
    runtime.surface.setZoom(1.5);
    pointer(runtime.canvas, "pointerup", move, 25);

    runtime.surface.setZoom(1);
    runtime.surface.refresh();
    pointer(runtime.canvas, "pointerdown", boundary, 26);
    pointer(runtime.canvas, "pointermove", move, 26);
    fixture.editor.update(
      () => $getRoot().getAllTextNodes()[0]?.setTextContent("changed"),
      { discrete: true },
    );
    pointer(runtime.canvas, "pointerup", move, 26);

    pointer(runtime.canvas, "pointerdown", boundary, 27);
    pointer(runtime.canvas, "pointermove", move, 27);
    runtime.surface.dispose();
    pointer(runtime.canvas, "pointerup", move, 27);
    expect(payloads).toEqual([]);
  });

  it("uses source-space deltas under zoom", async () => {
    const fixture = createNestedFixture(cleanups);
    const payloads: CanvasBlockGridResizePayload[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        INNER_GRID_RESIZE_COMMAND,
        (payload) => {
          payloads.push(payload);
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    runtime.surface.setZoom(2);
    runtime.surface.refresh();
    const inner = requireBlock(
      nestedLayout(fixture.editor),
      fixture.innerGridKey,
    );
    const sourceBoundary = {
      x: gridOrigin(inner).x + inner.grid!.columnOffsets[1]!,
      y: gridOrigin(inner).y + inner.grid!.height / 2,
    };
    const clientBoundary = {
      x: sourceBoundary.x * 2,
      y: sourceBoundary.y * 2,
    };

    pointer(runtime.canvas, "pointerdown", clientBoundary, 28);
    pointer(
      runtime.canvas,
      "pointerup",
      { ...clientBoundary, x: clientBoundary.x + 20 },
      28,
    );
    expect(payloads[0]).toMatchObject({
      axis: "column",
      trackIndex: 0,
      trackSizes: [90, 80],
    });
  });

  it("paints only direct cells in the selected grid scope", () => {
    const fixture = createNestedFixture(cleanups);
    const layout = nestedLayout(fixture.editor);
    const recorder = createCanvasContextRecorder();
    const canvas = document.createElement("canvas");
    const outerCell = layout.blocks[0]!.grid!.cells.find(
      (cell) => cell.source.key === fixture.outerFirstCellKey,
    )!;
    const innerGridBlock = requireBlock(layout, fixture.innerGridKey);
    const innerCell = innerGridBlock.grid!.cells.find(
      (cell) => cell.source.key === fixture.innerFirstCellKey,
    )!;

    executeCanvasDisplayListForTest(recorder.context, canvas, {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      gridSelection: {
        gridKey: fixture.outerGridKey,
        // A descendant key may appear in selection.getNodes(); it must not
        // cause a second, nested highlight.
        cellKeys: new Set([
          fixture.outerFirstCellKey,
          fixture.innerFirstCellKey,
        ]),
      },
      showCaret: false,
    });
    expect(selectionRects(recorder)).toEqual([
      expect.objectContaining({
        x: outerCell.rect.x + 1,
        y: outerCell.rect.y + 1,
        width: outerCell.rect.width - 2,
        height: outerCell.rect.height - 2,
      }),
    ]);

    recorder.reset();
    executeCanvasDisplayListForTest(recorder.context, canvas, {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      gridSelection: {
        gridKey: fixture.innerGridKey,
        cellKeys: new Set([fixture.innerFirstCellKey]),
      },
      showCaret: false,
    });
    expect(selectionRects(recorder)).toEqual([
      expect.objectContaining({
        x: innerCell.rect.x + 1,
        y: innerCell.rect.y + 1,
        width: innerCell.rect.width - 2,
        height: innerCell.rect.height - 2,
      }),
    ]);
  });

  it("paints a two-pixel resize guide without reflow", () => {
    const fixture = createNestedFixture(cleanups);
    const layout = nestedLayout(fixture.editor);
    const inner = requireBlock(layout, fixture.innerGridKey);
    const recorder = createCanvasContextRecorder();
    const canvas = document.createElement("canvas");
    const state = fixture.editor.getEditorState();

    executeCanvasDisplayListForTest(recorder.context, canvas, {
      layout,
      cssWidth: layout.width,
      cssHeight: layout.height,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      gridResizePreview: {
        gridKey: fixture.innerGridKey,
        axis: "column",
        trackIndex: 0,
        trackSizes: [95, 80],
      },
      showCaret: false,
    });

    expect(fixture.editor.getEditorState()).toBe(state);
    expect(
      recorder.records.filter(
        (record) =>
          record.kind === "fillRect" && record.fillStyle === "#2563eb",
      ),
    ).toEqual([
      expect.objectContaining({
        x: gridOrigin(inner).x + 94,
        y: gridOrigin(inner).y,
        width: 2,
        height: inner.grid!.height,
      }),
    ]);
  });

  it("fails destructive generic input closed across different grid paths", async () => {
    const fixture = createNestedFixture(cleanups);
    let pasteDispatches = 0;
    let cutDispatches = 0;
    let controlledInsertions = 0;
    cleanups.push(
      fixture.editor.registerCommand(
        PASTE_COMMAND,
        () => {
          pasteDispatches += 1;
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      fixture.editor.registerCommand(
        CUT_COMMAND,
        () => {
          cutDispatches += 1;
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
      fixture.editor.registerCommand(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        () => {
          controlledInsertions += 1;
          return true;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = nestedLayout(fixture.editor);
    const outerFirst = requireBlock(layout, fixture.outerFirstParagraphKey);
    const innerFirst = requireBlock(layout, fixture.innerFirstParagraphKey);
    setRangeSelectionFromBlockOffsets(
      fixture.editor,
      outerFirst,
      1,
      innerFirst,
      1,
    );
    runtime.surface.refresh();
    const textBefore = readDocumentText(fixture.editor);

    expect(beforeInput(runtime.ime, "insertText", "X").defaultPrevented).toBe(
      true,
    );
    expect(
      beforeInput(runtime.ime, "deleteContentBackward").defaultPrevented,
    ).toBe(true);
    expect(key(runtime.host, "Backspace").defaultPrevented).toBe(true);
    expect(key(runtime.host, "Delete").defaultPrevented).toBe(true);
    expect(
      clipboardEvent(runtime.ime, "paste", { "text/plain": "replacement" })
        .event.defaultPrevented,
    ).toBe(true);
    expect(clipboardEvent(runtime.ime, "cut").event.defaultPrevented).toBe(
      true,
    );

    runtime.ime.dispatchEvent(compositionEvent("compositionstart", ""));
    runtime.ime.dispatchEvent(compositionEvent("compositionupdate", "中"));
    runtime.ime.dispatchEvent(compositionEvent("compositionend", "中"));

    expect(readDocumentText(fixture.editor)).toBe(textBefore);
    expect({ pasteDispatches, cutDispatches, controlledInsertions }).toEqual({
      pasteDispatches: 0,
      cutDispatches: 0,
      controlledInsertions: 0,
    });
    fixture.editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(false);
        expect(selection.anchor.key).toBe(fixture.outerFirstTextKey);
        expect(selection.focus.key).toBe(fixture.innerFirstTextKey);
      }
    });
  });

  it("does not let an outer grid claim a nested grid cell container", () => {
    const fixture = createNestedFixture(cleanups, true);

    expect(() => projectEditorStateForTest(fixture.editor)).toThrow(
      /must reference a descendant block-container projection/i,
    );
  });
});

function createNestedFixture(
  cleanups: Array<() => void>,
  claimNestedCellFromOuter = false,
  outerFirstParagraphText = "outer-a",
  cellPadding = 0,
) {
  const editor = createEditor({ extensions: [FixtureGridExtension] });
  cleanups.push(() => editor.dispose());
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  cleanups.push(
    canvas.output.registerNodeAdapter(
      createFixtureGridAdapter(claimNestedCellFromOuter, {
        columnWidth: 80,
        cellPadding,
      }),
    ),
    canvas.output.registerNodeAdapter(FixtureGridRowAdapter),
    canvas.output.registerNodeAdapter(FixtureGridCellAdapter),
  );

  const keys = {
    outerGridKey: "",
    outerFirstCellKey: "",
    outerSecondCellKey: "",
    outerFirstParagraphKey: "",
    outerFirstTextKey: "",
    outerSecondParagraphKey: "",
    innerGridKey: "",
    innerFirstCellKey: "",
    innerSecondCellKey: "",
    innerFirstParagraphKey: "",
    innerFirstTextKey: "",
    innerSecondParagraphKey: "",
  };
  editor.update(
    () => {
      const outer = $createFixtureGridNode();
      const outerRow = $createFixtureGridRowNode();
      const outerFirst = $createFixtureGridCellNode();
      const outerSecond = $createFixtureGridCellNode();
      const outerFirstText = $createTextNode(outerFirstParagraphText);
      const outerFirstParagraph = $createParagraphNode().append(outerFirstText);
      outerFirst.append(outerFirstParagraph);
      const outerSecondParagraph = $createParagraphNode().append(
        $createTextNode("outer-b"),
      );
      outerSecond.append(outerSecondParagraph);

      const inner = $createFixtureGridNode();
      const innerRow = $createFixtureGridRowNode();
      const innerFirst = $createFixtureGridCellNode();
      const innerSecond = $createFixtureGridCellNode();
      const innerFirstText = $createTextNode("inner-a");
      const innerSecondText = $createTextNode("inner-b");
      const innerFirstParagraph = $createParagraphNode().append(innerFirstText);
      const innerSecondParagraph =
        $createParagraphNode().append(innerSecondText);
      innerFirst.append(innerFirstParagraph);
      innerSecond.append(innerSecondParagraph);
      innerRow.append(innerFirst, innerSecond);
      inner.append(innerRow);
      outerFirst.append(inner);
      outerRow.append(outerFirst, outerSecond);
      outer.append(outerRow);
      $getRoot().clear().append(outer);

      Object.assign(keys, {
        outerGridKey: outer.getKey(),
        outerFirstCellKey: outerFirst.getKey(),
        outerSecondCellKey: outerSecond.getKey(),
        outerFirstParagraphKey: outerFirstParagraph.getKey(),
        outerFirstTextKey: outerFirstText.getKey(),
        outerSecondParagraphKey: outerSecondParagraph.getKey(),
        innerGridKey: inner.getKey(),
        innerFirstCellKey: innerFirst.getKey(),
        innerSecondCellKey: innerSecond.getKey(),
        innerFirstParagraphKey: innerFirstParagraph.getKey(),
        innerFirstTextKey: innerFirstText.getKey(),
        innerSecondParagraphKey: innerSecondParagraph.getKey(),
      });
    },
    { discrete: true },
  );
  return { editor, ...keys };
}

function createFragmentableFixture(cleanups: Array<() => void>) {
  const editor = createEditor({ extensions: [FixtureGridExtension] });
  cleanups.push(() => editor.dispose());
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  cleanups.push(
    canvas.output.registerNodeAdapter(createFixtureGridAdapter(false)),
    canvas.output.registerNodeAdapter(FixtureGridRowAdapter),
    canvas.output.registerNodeAdapter(FixtureGridCellAdapter),
  );
  let gridKey = "";
  editor.update(
    () => {
      const grid = $createFixtureGridNode();
      gridKey = grid.getKey();
      for (const text of ["row-a", "row-b", "row-c"]) {
        const row = $createFixtureGridRowNode();
        const cell = $createFixtureGridCellNode();
        cell.append($createParagraphNode().append($createTextNode(text)));
        row.append(cell);
        grid.append(row);
      }
      $getRoot().clear().append(grid);
    },
    { discrete: true },
  );
  return { editor, gridKey };
}

function createNarrowGridFixture(cleanups: Array<() => void>) {
  const editor = createEditor({ extensions: [FixtureGridExtension] });
  cleanups.push(() => editor.dispose());
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  cleanups.push(
    canvas.output.registerNodeAdapter(
      createFixtureGridAdapter(false, {
        columnWidth: 52,
        cellPadding: 8,
      }),
    ),
    canvas.output.registerNodeAdapter(FixtureGridRowAdapter),
    canvas.output.registerNodeAdapter(FixtureGridCellAdapter),
  );
  let gridKey = "";
  let paragraphKey = "";
  editor.update(
    () => {
      const grid = $createFixtureGridNode();
      const row = $createFixtureGridRowNode();
      const cell = $createFixtureGridCellNode();
      const paragraph = $createParagraphNode().append(
        $createTextNode("abcdef"),
      );
      gridKey = grid.getKey();
      paragraphKey = paragraph.getKey();
      cell.append(paragraph);
      row.append(cell);
      grid.append(row);
      $getRoot().clear().append(grid);
    },
    { discrete: true },
  );
  return { editor, gridKey, paragraphKey };
}

function createBelowMinimumResizeFixture(cleanups: Array<() => void>) {
  const editor = createEditor({ extensions: [FixtureGridExtension] });
  cleanups.push(() => editor.dispose());
  const canvas = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  );
  cleanups.push(
    canvas.output.registerNodeAdapter(
      createFixtureGridAdapter(false, {
        columnWidth: 24,
        cellPadding: 0,
      }),
    ),
    canvas.output.registerNodeAdapter(FixtureGridRowAdapter),
    canvas.output.registerNodeAdapter(FixtureGridCellAdapter),
  );
  let gridKey = "";
  editor.update(
    () => {
      const grid = $createFixtureGridNode();
      const row = $createFixtureGridRowNode();
      for (let index = 0; index < 2; index += 1) {
        const cell = $createFixtureGridCellNode();
        cell.append($createParagraphNode());
        row.append(cell);
      }
      gridKey = grid.getKey();
      grid.append(row);
      $getRoot().clear().append(grid);
    },
    { discrete: true },
  );
  return { editor, gridKey };
}

function createFixtureGridAdapter(
  claimNestedCellFromOuter: boolean,
  dimensions: Readonly<{
    columnWidth: number;
    cellPadding: number;
  }> = { columnWidth: 80, cellPadding: 0 },
) {
  return defineCanvasNodeAdapter({
    id: `fixture/NestedBlockGrid/${String(claimNestedCellFromOuter)}/${dimensions.columnWidth.toString()}/${dimensions.cellPadding.toString()}`,
    node: FixtureGridNode,
    editing: "children" as const,
    project(node, context) {
      const rows = node
        .getChildren()
        .filter(
          (child): child is FixtureGridRowNode =>
            child instanceof FixtureGridRowNode,
        );
      const directCells = rows.map((row) =>
        row
          .getChildren()
          .filter(
            (child): child is FixtureGridCellNode =>
              child instanceof FixtureGridCellNode,
          ),
      );
      const columnCount = Math.max(
        1,
        ...directCells.map((cells) => cells.length),
      );
      const cells = directCells.flatMap((row, rowIndex) =>
        row.map((cell, column) => ({
          key: cell.getKey(),
          row: rowIndex,
          column,
        })),
      );
      const nested = node.getParent() instanceof FixtureGridCellNode;
      if (claimNestedCellFromOuter && !nested) {
        const nestedCell = findNestedCell(node);
        if (nestedCell !== null && cells[0] !== undefined) {
          cells[0] = { ...cells[0], key: nestedCell.getKey() };
        }
      }
      return context.blockGrid(node, {
        columnWidths: Array.from(
          { length: columnCount },
          () => dimensions.columnWidth,
        ),
        rowHeights: Array.from({ length: Math.max(1, rows.length) }, () => 0),
        cells,
        cellPadding: dimensions.cellPadding,
        lineHeight: 20,
        borderColor: "#94a3b8",
        selectionCommand: nested
          ? INNER_GRID_SELECTION_COMMAND
          : OUTER_GRID_SELECTION_COMMAND,
        resize: {
          command: nested
            ? INNER_GRID_RESIZE_COMMAND
            : OUTER_GRID_RESIZE_COMMAND,
          columns: {
            minimumSize: 32,
            maximumTotalSize: "available-inline-size",
          },
          rows: { minimumSize: 20 },
          handleSize: 8,
        },
      });
    },
  });
}

function findNestedCell(node: FixtureGridNode): FixtureGridCellNode | null {
  for (const child of node.getChildren()) {
    if (child instanceof FixtureGridNode) {
      for (const descendant of child.getAllTextNodes()) {
        const cell = descendant.getParent()?.getParent();
        if (cell instanceof FixtureGridCellNode) {
          return cell;
        }
      }
    }
    if (child instanceof ParagraphNode) {
      const nested = child
        .getChildren()
        .find((candidate) => candidate instanceof FixtureGridNode);
      if (nested instanceof FixtureGridNode) {
        const cell = findNestedCell(nested);
        if (cell !== null) {
          return cell;
        }
      }
    }
  }
  for (const text of node.getAllTextNodes()) {
    let parent = text.getParent();
    while (parent !== null && !parent.is(node)) {
      if (parent instanceof FixtureGridCellNode) {
        const ownerGrid = parent.getParent()?.getParent();
        if (ownerGrid instanceof FixtureGridNode && !ownerGrid.is(node)) {
          return parent;
        }
      }
      parent = parent.getParent();
    }
  }
  return null;
}

function $createFixtureGridNode(): FixtureGridNode {
  return $applyNodeReplacement(new FixtureGridNode());
}

function $createFixtureGridRowNode(): FixtureGridRowNode {
  return $applyNodeReplacement(new FixtureGridRowNode());
}

function $createFixtureGridCellNode(): FixtureGridCellNode {
  return $applyNodeReplacement(new FixtureGridCellNode());
}

function nestedLayout(editor: LexicalEditor): DocumentLayout {
  return layoutEditorStateForTest(editor, {
    width: WIDTH,
    padding: 0,
    lineHeight: 20,
    measureText,
  });
}

function requireBlock(layout: DocumentLayout, key: string): BlockLayout {
  const block = findBlockInLayout(layout, key);
  if (block === undefined) {
    throw new Error(`expected Canvas block ${key}`);
  }
  return block;
}

function paragraphInputWidth(block: BlockLayout): number | undefined {
  const fingerprint = block.paragraphResource?.fingerprint;
  if (fingerprint === undefined) {
    return undefined;
  }
  return (JSON.parse(fingerprint) as { input?: { width?: number } }).input
    ?.width;
}

function gridOrigin(block: BlockLayout): Readonly<{ x: number; y: number }> {
  const grid = block.grid;
  const firstCell = grid?.cells[0];
  if (grid === undefined || firstCell === undefined) {
    throw new Error(`expected a positioned block grid ${block.key}`);
  }
  return {
    x: firstCell.rect.x - (grid.columnOffsets[firstCell.source.column] ?? 0),
    y: firstCell.rect.y - (grid.rowOffsets[firstCell.source.row] ?? 0),
  };
}

function pointAtOffset(
  block: BlockLayout,
  offset: number,
): Readonly<{ x: number; y: number }> {
  const line = block.lines[0];
  if (line === undefined) {
    throw new Error(`expected a text line in ${block.key}`);
  }
  const paragraph = block.paragraph;
  const origin = block.paragraphOrigin;
  if (paragraph === undefined || origin === undefined) {
    throw new Error(`expected paragraph geometry in ${block.key}`);
  }
  const caret = paragraph.caretRect(offset, "downstream");
  return {
    x: origin.x + caret.rect.x,
    y: origin.y + caret.rect.y + caret.rect.height / 2,
  };
}

async function attachCanvasRuntime(
  editor: LexicalEditor,
  cleanups: Array<() => void>,
) {
  const recorder = createCanvasContextRecorder();
  cleanups.push(stubCanvas2d(recorder));
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: WIDTH });
  Object.defineProperty(container, "clientHeight", { value: HEIGHT });
  document.body.appendChild(container);
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container,
    options: {
      width: WIDTH,
      height: HEIGHT,
      padding: 0,
      textStyle: { heightMultiplier: 20 / 16 },
    },
  });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const host = container.firstElementChild;
  const canvas = container.querySelector("canvas");
  const ime = container.querySelector("textarea");
  if (!(host instanceof HTMLElement) || canvas === null || ime === null) {
    throw new Error("expected a mounted Canvas surface");
  }
  return { recorder, surface, host, canvas, ime };
}

function stubCanvas2d(recorder: CanvasContextRecorder): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(id: string) {
    return id === "2d"
      ? (recorder.context as unknown as CanvasRenderingContext2D)
      : null;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

function pointer(
  target: HTMLCanvasElement,
  type: "pointerdown" | "pointermove" | "pointerup",
  point: Readonly<{ x: number; y: number }>,
  pointerId: number,
): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: point.x,
    clientY: point.y,
    pointerId,
  });
  target.dispatchEvent(event);
  return event;
}

function beforeInput(
  target: HTMLTextAreaElement,
  inputType: string,
  data: string | null = null,
): InputEvent {
  const event = new InputEvent("beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType,
    data,
  });
  target.dispatchEvent(event);
  return event;
}

function clipboardEvent(
  target: HTMLElement,
  type: "cut" | "paste",
  data: Readonly<Record<string, string>> = {},
): { readonly event: ClipboardEvent; readonly transfer: DataTransfer } {
  const transfer = new DataTransfer();
  for (const [mimeType, value] of Object.entries(data)) {
    transfer.setData(mimeType, value);
  }
  const event = new ClipboardEvent(type, {
    bubbles: true,
    cancelable: true,
    clipboardData: transfer,
  });
  target.dispatchEvent(event);
  return { event, transfer };
}

function compositionEvent(
  type: "compositionstart" | "compositionupdate" | "compositionend",
  data: string,
): CompositionEvent {
  const event = new CompositionEvent(type);
  Object.defineProperty(event, "data", { value: data });
  return event;
}

function key(target: HTMLElement, value: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: value,
  });
  target.dispatchEvent(event);
  return event;
}

function expectCollapsedTextPoint(
  editor: LexicalEditor,
  textKey: string,
  offset: number,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if ($isRangeSelection(selection)) {
      expect(selection.isCollapsed()).toBe(true);
      expect(selection.focus).toMatchObject({
        key: textKey,
        offset,
        type: "text",
      });
    }
  });
}

function selectionRects(recorder: CanvasContextRecorder) {
  return recorder.records.filter(
    (record) =>
      record.kind === "fillRect" &&
      record.fillStyle === "rgba(37, 99, 235, 0.2)",
  );
}

function readDocumentText(editor: LexicalEditor): string {
  return editor.getEditorState().read(() => $getRoot().getTextContent());
}
