// @vitest-environment happy-dom

import { signal } from "@lexical/extension";
import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  type TableCellNode,
  type TableNode,
} from "@lexical/table";
import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isTextNode,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  configExtension,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  UNDO_COMMAND,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createTestEditor,
  layoutEditorStateForTest,
  type CanvasContextRecorder,
  type DocumentLayout,
} from "@soeditor/testing";

import {
  configureTableFullTestExtension,
  NestedTableFullTestExtension,
  TableFullTestExtension,
} from "./test-extensions.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";
import {
  SET_TABLE_COLUMN_WIDTHS_COMMAND,
  SET_TABLE_ROW_HEIGHT_COMMAND,
} from "../interaction/resize/commands.js";
import { TableCanvasPluginExtension } from "../canvas/extension.js";
import { TableExtension } from "../extension.js";
import { TableResizePluginExtension } from "../interaction/resize/extension.js";

const SURFACE_WIDTH = 640;
const SURFACE_HEIGHT = 420;
const MINIMUM_COLUMN_WIDTH = 40;
const MINIMUM_ROW_HEIGHT = 40;
const measureText = (text: string): number => text.length * 8;

type DisposableEditor = LexicalEditor & { dispose(): void };
type BlockLayout = DocumentLayout["blocks"][number];
type ResizeAxis = "column" | "row";

interface FlatFixture {
  readonly editor: DisposableEditor;
  readonly tableKey: string;
  readonly rowKeys: readonly string[];
  readonly cellKeys: readonly string[];
  readonly textKeys: readonly string[];
}

interface CanvasRuntime {
  readonly host: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly recorder: CanvasContextRecorder;
}

describe("@soeditor/table Canvas block-grid resize", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("keeps resize active when Canvas and Resize are installed as top-level peers", async () => {
    const fixture = keepEditor(
      createFlatFixture(
        createTestEditor(
          TableExtension,
          TableCanvasPluginExtension,
          TableResizePluginExtension,
        ),
        2,
        2,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);

    const columnStart = boundaryPoint(block, "column", 0);
    drag(
      runtime.canvas,
      columnStart,
      offsetPoint(columnStart, "column", 24),
      201,
    );
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([initialColumnWidths[0]! + 24, initialColumnWidths[1]!]);

    const relaid = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialRowHeight = trackSize(relaid, "row", 0);
    const rowStart = boundaryPoint(relaid, "row", 0);
    drag(runtime.canvas, rowStart, offsetPoint(rowStart, "row", 18), 202);
    expect(readTableState(fixture.editor, fixture.tableKey).rowHeights[0]).toBe(
      initialRowHeight + 18,
    );
  });

  it("dynamically gates Canvas resize without changing table document state", async () => {
    const enabled = signal(false);
    const fixture = keepEditor(
      createFlatFixture(
        createTestEditor(
          TableExtension,
          TableCanvasPluginExtension,
          configExtension(TableResizePluginExtension, {
            enabled,
          }),
        ),
        2,
        2,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const initialBlock = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialWidths = columnTrackSizes(initialBlock);
    const initialPoint = boundaryPoint(initialBlock, "column", 0);
    const before = documentJSON(fixture.editor);

    drag(
      runtime.canvas,
      initialPoint,
      offsetPoint(initialPoint, "column", 24),
      301,
    );
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );
    expect(documentJSON(fixture.editor)).toEqual(before);

    enabled.value = true;
    fixture.editor.update(() => requireTable(fixture.tableKey).markDirty(), {
      discrete: true,
    });
    await nextAnimationFrame();

    const activeBlock = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const activePoint = boundaryPoint(activeBlock, "column", 0);
    drag(
      runtime.canvas,
      activePoint,
      offsetPoint(activePoint, "column", 24),
      302,
    );
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([initialWidths[0]! + 24, initialWidths[1]!]);

    enabled.value = false;
    fixture.editor.update(() => requireTable(fixture.tableKey).markDirty(), {
      discrete: true,
    });
    await nextAnimationFrame();
    const lockedWidths = readTableState(
      fixture.editor,
      fixture.tableKey,
    ).columnWidths;
    const lockedBlock = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const lockedPoint = boundaryPoint(lockedBlock, "column", 0);
    drag(
      runtime.canvas,
      lockedPoint,
      offsetPoint(lockedPoint, "column", 18),
      303,
    );
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual(lockedWidths);
  });

  it("previews without EditorState mutation, paints a guide, and materializes all column widths once", async () => {
    const resizeGuideColor = "#7c3aed";
    const fixture = keepEditor(
      createFlatFixture(
        createTestEditor(
          configureTableFullTestExtension({
            visualTheme: {
              ...DEFAULT_TABLE_VISUAL_THEME,
              accent: resizeGuideColor,
            },
          }),
        ),
        2,
        2,
      ),
    );
    const commits: Array<{
      readonly tableKey: string;
      readonly widths: readonly number[] | undefined;
      readonly resizedColumnIndex?: number;
    }> = [];
    cleanups.push(
      fixture.editor.registerCommand(
        SET_TABLE_COLUMN_WIDTHS_COMMAND,
        (payload) => {
          commits.push(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0);
    const end = offsetPoint(start, "column", 30);
    const before = documentJSON(fixture.editor);

    pointer(runtime.canvas, "pointerdown", start, 1);
    await nextAnimationFrame();
    runtime.recorder.reset();
    pointer(runtime.canvas, "pointermove", end, 1);

    expect(documentJSON(fixture.editor)).toBe(before);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );
    expect(commits).toEqual([]);
    await nextAnimationFrame();
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(
      resizeGuideRecords(runtime.recorder, "column", resizeGuideColor),
    ).not.toHaveLength(0);

    pointer(runtime.canvas, "pointerup", end, 1);
    flushEditor(fixture.editor);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([initialColumnWidths[0]! + 30, initialColumnWidths[1]!]);
    expect(commits).toEqual([
      {
        tableKey: fixture.tableKey,
        widths: [initialColumnWidths[0]! + 30, initialColumnWidths[1]!],
        resizedColumnIndex: 0,
      },
    ]);
  });

  it("materializes compressed auto-fit siblings below the active resize minimum", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 30));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    expect(initialColumnWidths).toEqual(Array.from({ length: 30 }, () => 24));
    const start = boundaryPoint(block, "column", 0);

    drag(runtime.canvas, start, offsetPoint(start, "column", 20), 203);

    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([44, ...Array.from({ length: 29 }, () => 24)]);
  });

  it("commits a row boundary to the directly-owned TableRow height", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 2, 2));
    const commits: Array<{
      readonly tableKey: string;
      readonly rowKey: string;
      readonly height: number | undefined;
    }> = [];
    cleanups.push(
      fixture.editor.registerCommand(
        SET_TABLE_ROW_HEIGHT_COMMAND,
        (payload) => {
          commits.push(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const initialHeight = trackSize(block, "row", 0);
    const start = boundaryPoint(block, "row", 0);
    const end = offsetPoint(start, "row", 24);

    pointer(runtime.canvas, "pointerdown", start, 2);
    pointer(runtime.canvas, "pointermove", end, 2);
    pointer(runtime.canvas, "pointerup", end, 2);
    flushEditor(fixture.editor);

    const state = readTableState(fixture.editor, fixture.tableKey);
    expect(state.rowHeights[0]).toBe(initialHeight + 24);
    expect(state.rowHeights[1]).toBeUndefined();
    expect(commits).toEqual([
      {
        tableKey: fixture.tableKey,
        rowKey: fixture.rowKeys[0],
        height: initialHeight + 24,
      },
    ]);
  });

  it("clamps a column resize to minimumColumnWidth", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0);
    const end = offsetPoint(start, "column", -1_000);

    drag(runtime.canvas, start, end, 3);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([MINIMUM_COLUMN_WIDTH, initialColumnWidths[1]!]);
  });

  it("allows column resize to grow the table beyond the current page inline size", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0);
    const end = offsetPoint(start, "column", 1_000);

    drag(runtime.canvas, start, end, 103);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([initialColumnWidths[0]! + 1_000, initialColumnWidths[1]!]);
  });

  it("clamps a row resize to minimumRowHeight", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 2, 1));
    fixture.editor.update(
      () => {
        const row = $getNodeByKey(fixture.rowKeys[0] ?? "");
        if (!$isTableRowNode(row)) {
          throw new Error("expected first TableRowNode fixture");
        }
        row.setHeight(64);
      },
      { discrete: true },
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const start = boundaryPoint(block, "row", 0);
    const end = offsetPoint(start, "row", -1_000);

    drag(runtime.canvas, start, end, 4);
    const state = readTableState(fixture.editor, fixture.tableKey);
    expect(state.rowHeights[0]).toBe(MINIMUM_ROW_HEIGHT);
    expect(state.rowHeights[1]).toBeUndefined();
  });

  it("resizes the final column from the grid outer boundary", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = offsetPoint(boundaryPoint(block, "column", 1), "column", -1);
    const end = offsetPoint(start, "column", 18);

    drag(runtime.canvas, start, end, 5);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([initialColumnWidths[0]!, initialColumnWidths[1]! + 18]);
  });

  it("does not commit a boundary pointerdown followed by pointerup without movement", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    const commits: unknown[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        SET_TABLE_COLUMN_WIDTHS_COMMAND,
        (payload) => {
          commits.push(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const point = boundaryPoint(block, "column", 0);
    const before = documentJSON(fixture.editor);

    pointer(runtime.canvas, "pointerdown", point, 6);
    pointer(runtime.canvas, "pointerup", point, 6);
    flushEditor(fixture.editor);

    expect(documentJSON(fixture.editor)).toBe(before);
    expect(commits).toEqual([]);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );
  });

  it.each([
    {
      name: "pointercancel",
      cancel(runtime: CanvasRuntime, point: Point, pointerId: number) {
        pointer(runtime.canvas, "pointercancel", point, pointerId);
      },
    },
    {
      name: "Escape",
      cancel(runtime: CanvasRuntime) {
        key(runtime.host, "Escape");
      },
    },
    {
      name: "lostpointercapture",
      cancel(runtime: CanvasRuntime, point: Point, pointerId: number) {
        pointer(runtime.canvas, "lostpointercapture", point, pointerId);
      },
    },
  ])("cancels a preview on $name without mutation", async ({ cancel }) => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0);
    const end = offsetPoint(start, "column", 36);
    const before = documentJSON(fixture.editor);
    const pointerId = 10;

    pointer(runtime.canvas, "pointerdown", start, pointerId);
    pointer(runtime.canvas, "pointermove", end, pointerId);
    cancel(runtime, end, pointerId);
    pointer(runtime.canvas, "pointerup", end, pointerId);
    flushEditor(fixture.editor);

    expect(documentJSON(fixture.editor)).toBe(before);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );
  });

  it("does not begin or commit resize while readonly", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0);
    const end = offsetPoint(start, "column", 30);
    const before = documentJSON(fixture.editor);
    fixture.editor.setEditable(false);

    drag(runtime.canvas, start, end, 11);

    expect(documentJSON(fixture.editor)).toBe(before);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );
  });

  it("drops a stale preview after an external EditorState update", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0);
    const end = offsetPoint(start, "column", 30);

    pointer(runtime.canvas, "pointerdown", start, 12);
    pointer(runtime.canvas, "pointermove", end, 12);
    setText(fixture.editor, fixture.textKeys[0]!, "external");
    await nextAnimationFrame();
    const afterExternalUpdate = documentJSON(fixture.editor);
    pointer(runtime.canvas, "pointerup", end, 12);
    flushEditor(fixture.editor);

    expect(documentJSON(fixture.editor)).toBe(afterExternalUpdate);
    expect(readTableState(fixture.editor, fixture.tableKey)).toMatchObject({
      columnWidths: undefined,
      texts: ["external", "cell-2"],
    });
  });

  it("commits one undoable and redoable resize history step", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    selectText(fixture.editor, fixture.textKeys[0]!);
    seedHistoryBoundary(fixture.editor);
    const before = documentJSON(fixture.editor);
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0);
    const end = offsetPoint(start, "column", 28);

    drag(runtime.canvas, start, end, 13);
    const after = documentJSON(fixture.editor);
    expect(after).not.toBe(before);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([initialColumnWidths[0]! + 28, initialColumnWidths[1]!]);

    expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    flushEditor(fixture.editor);
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(readTableState(fixture.editor, fixture.tableKey).columnWidths).toBe(
      undefined,
    );

    expect(fixture.editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    flushEditor(fixture.editor);
    expect(documentJSON(fixture.editor)).toBe(after);
  });

  it("converts a zoomed client delta back to logical track units", async () => {
    const fixture = keepEditor(createFlatFixture(createTableEditor(), 1, 2));
    const zoom = 2;
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups, zoom);
    const block = requireGridBlock(
      tableLayout(fixture.editor, SURFACE_WIDTH / zoom),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0, zoom);
    const end = offsetPoint(start, "column", 40);

    drag(runtime.canvas, start, end, 14);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([initialColumnWidths[0]! + 20, initialColumnWidths[1]!]);
  });

  it("maps a boundary hidden inside a merged cell to its logical column track", async () => {
    const fixture = keepEditor(createMergedFixture(createTableEditor()));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const block = requireGridBlock(
      tableLayout(fixture.editor),
      fixture.tableKey,
    );
    const initialColumnWidths = columnTrackSizes(block);
    const start = boundaryPoint(block, "column", 0);
    const end = offsetPoint(start, "column", 26);

    drag(runtime.canvas, start, end, 15);
    expect(
      readTableState(fixture.editor, fixture.tableKey).columnWidths,
    ).toEqual([
      initialColumnWidths[0]! + 26,
      initialColumnWidths[1]!,
      initialColumnWidths[2]!,
    ]);
  });

  it("resizes only the deepest nested table under the pointer", async () => {
    const fixture = keepEditor(createNestedFixture(createNestedTableEditor()));
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const innerBlock = requireGridBlock(layout, fixture.innerTableKey);
    const initialInnerWidths = columnTrackSizes(innerBlock);
    const start = boundaryPoint(innerBlock, "column", 0);
    const end = offsetPoint(start, "column", 22);

    drag(runtime.canvas, start, end, 16);
    expect(
      readTableState(fixture.editor, fixture.innerTableKey).columnWidths,
    ).toEqual([initialInnerWidths[0]! + 22, initialInnerWidths[1]!]);
    expect(
      readTableState(fixture.editor, fixture.outerTableKey).columnWidths,
    ).toBeUndefined();
  });

  function keepEditor<TFixture extends { readonly editor: DisposableEditor }>(
    fixture: TFixture,
  ): TFixture {
    cleanups.push(() => fixture.editor.dispose());
    return fixture;
  }
});

interface Point {
  readonly x: number;
  readonly y: number;
}

function createTableEditor(): DisposableEditor {
  return createTestEditor(TableFullTestExtension);
}

function createNestedTableEditor(): DisposableEditor {
  return createTestEditor(NestedTableFullTestExtension);
}

function createFlatFixture(
  editor: DisposableEditor,
  rows: number,
  columns: number,
): FlatFixture {
  let tableKey = "";
  let rowKeys: readonly string[] = [];
  let cellKeys: readonly string[] = [];
  let textKeys: readonly string[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      tableKey = table.getKey();
      const nextRowKeys: string[] = [];
      const nextCellKeys: string[] = [];
      const nextTextKeys: string[] = [];
      let index = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected TableRowNode fixture");
        }
        nextRowKeys.push(row.getKey());
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected TableCellNode fixture");
          }
          nextCellKeys.push(cell.getKey());
          nextTextKeys.push(setCellText(cell, `cell-${++index}`));
        }
      }
      rowKeys = nextRowKeys;
      cellKeys = nextCellKeys;
      textKeys = nextTextKeys;
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  return { editor, tableKey, rowKeys, cellKeys, textKeys };
}

function createMergedFixture(editor: DisposableEditor): FlatFixture {
  const fixture = createFlatFixture(editor, 1, 3);
  editor.update(
    () => {
      const table = requireTable(fixture.tableKey);
      const row = table.getFirstChild();
      if (!$isTableRowNode(row)) {
        throw new Error("expected merged fixture TableRowNode");
      }
      const owner = requireCell(row.getChildAtIndex(0));
      const covered = requireCell(row.getChildAtIndex(1));
      owner.setColSpan(2);
      covered.remove();
    },
    { discrete: true },
  );
  return fixture;
}

function createNestedFixture(editor: DisposableEditor): {
  readonly editor: DisposableEditor;
  readonly outerTableKey: string;
  readonly innerTableKey: string;
} {
  let outerTableKey = "";
  let innerTableKey = "";
  editor.update(
    () => {
      const outer = $createTableNodeWithDimensions(1, 2, false);
      const outerRow = outer.getFirstChild();
      if (!$isTableRowNode(outerRow)) {
        throw new Error("expected outer TableRowNode");
      }
      const outerFirst = requireCell(outerRow.getChildAtIndex(0));
      const outerSecond = requireCell(outerRow.getChildAtIndex(1));
      setCellText(outerFirst, "outer");
      setCellText(outerSecond, "tail");

      const inner = $createTableNodeWithDimensions(1, 2, false);
      const innerRow = inner.getFirstChild();
      if (!$isTableRowNode(innerRow)) {
        throw new Error("expected inner TableRowNode");
      }
      setCellText(requireCell(innerRow.getChildAtIndex(0)), "inner-1");
      setCellText(requireCell(innerRow.getChildAtIndex(1)), "inner-2");
      outerFirst.append(inner);
      $getRoot().clear().append(outer);

      outerTableKey = outer.getKey();
      innerTableKey = inner.getKey();
    },
    { discrete: true },
  );
  return { editor, outerTableKey, innerTableKey };
}

async function attachCanvasRuntime(
  editor: LexicalEditor,
  cleanups: Array<() => void>,
  zoom = 1,
): Promise<CanvasRuntime> {
  const recorder = createCanvasContextRecorder();
  cleanups.push(stubCanvas2d(recorder));
  const container = connectedContainer();
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container,
    options: {
      width: SURFACE_WIDTH,
      height: SURFACE_HEIGHT,
      padding: 0,
      textStyle: { heightMultiplier: 24 / 16 },
      zoom,
    },
  });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const host = container.firstElementChild;
  const canvas = container.querySelector("canvas");
  if (!(host instanceof HTMLElement) || canvas === null) {
    throw new Error("expected a mounted Canvas Surface runtime");
  }
  return { host, canvas, recorder };
}

function tableLayout(
  editor: LexicalEditor,
  width = SURFACE_WIDTH,
): DocumentLayout {
  return layoutEditorStateForTest(editor, {
    width,
    padding: 0,
    lineHeight: 24,
    measureText,
  });
}

function requireGridBlock(layout: DocumentLayout, key: string): BlockLayout {
  const block = findBlock(layout.blocks, key);
  if (block?.grid === undefined) {
    throw new Error(`expected Canvas block grid ${key}`);
  }
  return block;
}

function findBlock(
  blocks: readonly BlockLayout[],
  key: string,
): BlockLayout | null {
  for (const block of blocks) {
    if (block.key === key) {
      return block;
    }
    for (const cell of block.grid?.cells ?? []) {
      const nested = findBlock(cell.blocks, key);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
}

function boundaryPoint(
  block: BlockLayout,
  axis: ResizeAxis,
  trackIndex: number,
  zoom = 1,
): Point {
  const grid = block.grid;
  if (grid === undefined) {
    throw new Error(`expected block grid ${block.key}`);
  }
  const offset =
    axis === "column"
      ? grid.columnOffsets[trackIndex + 1]
      : grid.rowOffsets[trackIndex + 1];
  if (offset === undefined) {
    throw new Error(`missing ${axis} boundary ${trackIndex}`);
  }
  const firstCell = grid.cells[0];
  const originX =
    firstCell === undefined
      ? block.box.marginBox.x
      : firstCell.rect.x - (grid.columnOffsets[firstCell.source.column] ?? 0);
  const originY =
    firstCell === undefined
      ? block.box.marginBox.y
      : firstCell.rect.y - (grid.rowOffsets[firstCell.source.row] ?? 0);
  const safeColumnInterior = Math.min(
    20,
    (grid.columnOffsets[1] ?? grid.width) / 2,
  );
  const safeRowInterior = Math.min(20, (grid.rowOffsets[1] ?? grid.height) / 2);
  return axis === "column"
    ? {
        x: (originX + offset) * zoom,
        y: (originY + safeRowInterior) * zoom,
      }
    : {
        x: (originX + safeColumnInterior) * zoom,
        y: (originY + offset) * zoom,
      };
}

function trackSize(
  block: BlockLayout,
  axis: ResizeAxis,
  trackIndex: number,
): number {
  const offsets =
    axis === "column" ? block.grid?.columnOffsets : block.grid?.rowOffsets;
  const start = offsets?.[trackIndex];
  const end = offsets?.[trackIndex + 1];
  if (start === undefined || end === undefined) {
    throw new Error(`missing ${axis} track ${trackIndex}`);
  }
  return end - start;
}

function columnTrackSizes(block: BlockLayout): readonly number[] {
  const offsets = block.grid?.columnOffsets;
  if (offsets === undefined || offsets.length < 2) {
    throw new Error(`expected column tracks for ${block.key}`);
  }
  return Object.freeze(
    offsets.slice(0, -1).map((start, index) => offsets[index + 1]! - start),
  );
}

function offsetPoint(point: Point, axis: ResizeAxis, delta: number): Point {
  return axis === "column"
    ? { x: point.x + delta, y: point.y }
    : { x: point.x, y: point.y + delta };
}

function drag(
  target: HTMLCanvasElement,
  start: Point,
  end: Point,
  pointerId: number,
): void {
  pointer(target, "pointerdown", start, pointerId);
  pointer(target, "pointermove", end, pointerId);
  pointer(target, "pointerup", end, pointerId);
}

function pointer(
  target: HTMLCanvasElement,
  type:
    | "pointerdown"
    | "pointermove"
    | "pointerup"
    | "pointercancel"
    | "lostpointercapture",
  point: Point,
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

function key(target: HTMLElement, value: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: value,
  });
  target.dispatchEvent(event);
  return event;
}

function resizeGuideRecords(
  recorder: CanvasContextRecorder,
  axis: ResizeAxis,
  color = "#2563eb",
) {
  return recorder.records.filter(
    (record) =>
      record.kind === "fillRect" &&
      record.fillStyle === color &&
      (axis === "column" ? record.width === 2 : record.height === 2),
  );
}

function readTableState(
  editor: LexicalEditor,
  tableKey: string,
): {
  readonly columnWidths: readonly number[] | undefined;
  readonly rowHeights: readonly (number | undefined)[];
  readonly texts: readonly string[];
} {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error(`expected TableNode ${tableKey}`);
    }
    const widths = table.getColWidths();
    const rowHeights: Array<number | undefined> = [];
    const texts: string[] = [];
    for (const row of table.getChildren()) {
      if (!$isTableRowNode(row)) {
        throw new Error("expected direct TableRowNode");
      }
      rowHeights.push(row.getHeight());
      for (const cell of row.getChildren()) {
        if (!$isTableCellNode(cell)) {
          throw new Error("expected direct TableCellNode");
        }
        texts.push(cell.getTextContent());
      }
    }
    return {
      columnWidths: widths === undefined ? undefined : [...widths],
      rowHeights,
      texts,
    };
  });
}

function requireTable(tableKey: string): TableNode {
  const table = $getNodeByKey(tableKey);
  if (!$isTableNode(table)) {
    throw new Error(`expected TableNode ${tableKey}`);
  }
  return table;
}

function requireCell(
  node: ReturnType<TableNode["getFirstChild"]>,
): TableCellNode {
  if (!$isTableCellNode(node)) {
    throw new Error("expected TableCellNode");
  }
  return node;
}

function setCellText(cell: TableCellNode, value: string): string {
  const text = cell.getFirstDescendant();
  if (!$isTextNode(text)) {
    throw new Error("expected initial cell TextNode");
  }
  text.setTextContent(value);
  return text.getKey();
}

function setText(editor: LexicalEditor, textKey: string, value: string): void {
  editor.update(
    () => {
      const text = $getNodeByKey(textKey);
      if (!$isTextNode(text)) {
        throw new Error(`expected TextNode ${textKey}`);
      }
      text.setTextContent(value);
    },
    { discrete: true },
  );
}

function selectText(editor: LexicalEditor, textKey: string): void {
  editor.update(
    () => {
      const text = $getNodeByKey(textKey);
      if (!$isTextNode(text)) {
        throw new Error(`expected TextNode ${textKey}`);
      }
      text.select(0, 0);
    },
    { discrete: true },
  );
}

function seedHistoryBoundary(editor: LexicalEditor): void {
  editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
  editor.update(
    () => {
      const selection = $getSelection();
      if (selection !== null) {
        $setSelection(selection.clone());
      }
    },
    { discrete: true, tag: HISTORY_PUSH_TAG },
  );
}

function documentJSON(editor: LexicalEditor): string {
  return JSON.stringify(editor.getEditorState().toJSON());
}

function flushEditor(editor: LexicalEditor): void {
  editor.read(() => undefined);
}

async function nextAnimationFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

function connectedContainer(): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: SURFACE_WIDTH });
  Object.defineProperty(container, "clientHeight", { value: SURFACE_HEIGHT });
  document.body.appendChild(container);
  return container;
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
