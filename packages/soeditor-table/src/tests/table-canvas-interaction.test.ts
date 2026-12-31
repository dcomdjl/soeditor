// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
  $isTableSelection,
  type TableCellNode,
} from "@lexical/table";
import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_CRITICAL,
  type LexicalNode,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
  createTestEditor,
  layoutEditorStateForTest,
  type CanvasContextRecorder,
  type DocumentLayout,
} from "@soeditor/testing";
import { CAPTURE_CANVAS_VIEW_COMMAND } from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";

import { SET_CANVAS_TABLE_SELECTION_COMMAND } from "../canvas/selection-command.js";
import { resolveCurrentTableSelection } from "../editing/selection.js";
import { configureTableFullTestExtension } from "./test-extensions.js";
import {
  DEFAULT_TABLE_VISUAL_THEME,
  type TableVisualTheme,
} from "../presentation/visual-theme.js";

const SURFACE_WIDTH = 320;
const SURFACE_HEIGHT = 240;
const measureText = (text: string): number => text.length * 8;

type TestEditor = ReturnType<typeof createTestEditor>;
type GridCellLayout = NonNullable<
  DocumentLayout["blocks"][number]["grid"]
>["cells"][number];

interface CellFixture {
  readonly cellKey: string;
  readonly textKey: string;
}

describe("@soeditor/table Canvas interaction", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("places a collapsed RangeSelection in the clicked cell text", async () => {
    const fixture = createRectangularFixture(["AB", "CD", "EF", "GH"]);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const secondCell = gridCell(layout, fixture.cells[1]!.cellKey);

    click(runtime.canvas, pointAtOffset(secondCell, 1));

    fixture.editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) {
        throw new Error("expected a cell-local RangeSelection");
      }
      expect(selection.isCollapsed()).toBe(true);
      expect(selection.anchor).toMatchObject({
        key: fixture.cells[1]!.textKey,
        offset: 1,
        type: "text",
      });
      expect(selection.focus).toMatchObject({
        key: fixture.cells[1]!.textKey,
        offset: 1,
        type: "text",
      });
    });
  });

  it("keeps cell text input and IME preedit on the exact clicked sources", async () => {
    const fixture = createRectangularFixture(["AB", "CD", "EF", "GH"]);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const firstCell = gridCell(layout, fixture.cells[0]!.cellKey);
    const secondCell = gridCell(layout, fixture.cells[1]!.cellKey);

    click(runtime.canvas, pointAtOffset(firstCell, 1));
    expect(beforeInput(runtime.ime, "insertText", "X").defaultPrevented).toBe(
      true,
    );
    expect(readNodeText(fixture.editor, fixture.cells[0]!.textKey)).toBe("AXB");
    expect(readNodeText(fixture.editor, fixture.cells[1]!.textKey)).toBe("CD");

    click(runtime.canvas, pointAtOffset(secondCell, 1), 2);
    expectCollapsedTextPoint(fixture.editor, fixture.cells[1]!.textKey, 1);
    runtime.recorder.reset();
    runtime.measuredText.length = 0;
    runtime.ime.dispatchEvent(compositionEvent("compositionstart", ""));
    runtime.ime.dispatchEvent(compositionEvent("compositionupdate", "中"));
    await nextAnimationFrame();

    expect(readNodeText(fixture.editor, fixture.cells[1]!.textKey)).toBe("CD");
    const draftMeasuredText = [...runtime.measuredText];

    runtime.ime.dispatchEvent(compositionEvent("compositionend", "中"));
    expect(readNodeText(fixture.editor, fixture.cells[0]!.textKey)).toBe("AXB");
    expect(readNodeText(fixture.editor, fixture.cells[1]!.textKey)).toBe(
      "C中D",
    );
    expect(draftMeasuredText).toEqual(
      expect.arrayContaining([expect.stringContaining("中")]),
    );
  });

  it("dispatches the grid selection command across cells and paints every selected cell", async () => {
    const selectionBackgroundColor = "rgba(124, 58, 237, 0.27)";
    const fixture = createRectangularFixture(
      ["AB", "CD", "EF", "GH"],
      Object.freeze({ selectionTint: selectionBackgroundColor }),
    );
    cleanups.push(() => fixture.editor.dispose());
    const payloads: Array<{
      readonly gridKey: string;
      readonly anchorCellKey: string;
      readonly focusCellKey: string;
    }> = [];
    cleanups.push(
      fixture.editor.registerCommand(
        SET_CANVAS_TABLE_SELECTION_COMMAND,
        (payload) => {
          payloads.push(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const firstCell = gridCell(layout, fixture.cells[0]!.cellKey);
    const finalCell = gridCell(layout, fixture.cells[3]!.cellKey);

    pointer(runtime.canvas, "pointerdown", pointAtOffset(firstCell, 1), 3);
    runtime.recorder.reset();
    pointer(runtime.canvas, "pointermove", pointAtOffset(finalCell, 1), 3);
    pointer(runtime.canvas, "pointerup", pointAtOffset(finalCell, 1), 3);
    await nextAnimationFrame();

    expect(payloads.at(-1)).toEqual({
      gridKey: fixture.tableKey,
      anchorCellKey: fixture.cells[0]!.cellKey,
      focusCellKey: fixture.cells[3]!.cellKey,
    });
    fixture.editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isTableSelection(selection)).toBe(true);
      if (!$isTableSelection(selection)) {
        throw new Error("expected an official TableSelection");
      }
      expect(selection.tableKey).toBe(fixture.tableKey);
      expect(selection.anchor.key).toBe(fixture.cells[0]!.cellKey);
      expect(selection.focus.key).toBe(fixture.cells[3]!.cellKey);
      expect(resolveCurrentTableSelection()?.rectangle).toMatchObject({
        minColumn: 0,
        minRow: 0,
        maxColumn: 1,
        maxRow: 1,
      });
    });

    const selectionRects = runtime.recorder.records.filter(
      (record) =>
        record.kind === "fillRect" &&
        record.fillStyle === selectionBackgroundColor,
    );
    expect(selectionRects).toHaveLength(4);
    expect(selectionRects).toEqual(
      expect.arrayContaining(
        layout.blocks[0]!.grid!.cells.map((cell) =>
          expect.objectContaining({
            x: cell.rect.x + 1,
            y: cell.rect.y + 1,
            width: cell.rect.width - 2,
            height: cell.rect.height - 2,
          }),
        ),
      ),
    );

    runtime.recorder.reset();
    expect(
      fixture.editor.dispatchCommand(CAPTURE_CANVAS_VIEW_COMMAND, {
        resolve: (rasters) => expect(rasters.length).toBeGreaterThan(0),
      }),
    ).toBe(true);
    expect(
      runtime.recorder.records.some(
        (record) =>
          record.kind === "fillRect" &&
          record.fillStyle === selectionBackgroundColor,
      ),
    ).toBe(false);

    expect(key(runtime.host, "Escape").defaultPrevented).toBe(true);
    expectCollapsedTextPoint(fixture.editor, fixture.cells[3]!.textKey, 2);
  });

  it("continues a multi-move grid drag immediately after a DOM Surface detaches", async () => {
    const fixture = createGridFixture(
      3,
      3,
      Array.from({ length: 9 }, (_, index) => String(index)),
    );
    cleanups.push(() => fixture.editor.dispose());
    const domRoot = connectedContainer();
    const dom = attachDomSurface(fixture.editor, {
      mode: "dom",
      root: domRoot,
    });
    cleanups.push(() => dom.dispose());
    await dom.ready;
    // Let the official DOM TableObserver initialize before detaching the root.
    await nextTask();
    dom.dispose();
    await dom.closed;

    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const firstCell = gridCell(layout, fixture.cells[0]!.cellKey);
    const middleCell = gridCell(layout, fixture.cells[4]!.cellKey);
    const finalCell = gridCell(layout, fixture.cells[8]!.cellKey);

    pointer(runtime.canvas, "pointerdown", pointAtOffset(firstCell, 0), 31);
    pointer(runtime.canvas, "pointermove", pointAtOffset(middleCell, 0), 31);
    pointer(runtime.canvas, "pointermove", pointAtOffset(finalCell, 0), 31);
    pointer(runtime.canvas, "pointerup", pointAtOffset(finalCell, 0), 31);

    expectTableSelectionIdentity(
      fixture.editor,
      fixture.tableKey,
      fixture.cells[0]!.cellKey,
      fixture.cells[8]!.cellKey,
    );
    fixture.editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isTableSelection(selection)) {
        throw new Error("expected final TableSelection");
      }
      expect(resolveCurrentTableSelection()?.rectangle).toMatchObject({
        minColumn: 0,
        minRow: 0,
        maxColumn: 2,
        maxRow: 2,
      });
    });
  });

  it("moves Tab and Shift+Tab through cell-local editable leaves", async () => {
    const fixture = createRectangularFixture(["AB", "CD", "EF", "GH"]);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const firstCell = gridCell(layout, fixture.cells[0]!.cellKey);

    click(runtime.canvas, pointAtOffset(firstCell, 1));
    expect(key(runtime.host, "Tab").defaultPrevented).toBe(true);
    expectCollapsedTextPoint(fixture.editor, fixture.cells[1]!.textKey, 0);

    expect(key(runtime.host, "Tab", true).defaultPrevented).toBe(true);
    expectCollapsedTextPoint(fixture.editor, fixture.cells[0]!.textKey, 2);
  });

  it("preserves the official TableSelection when switching from Canvas to DOM", async () => {
    const fixture = createRectangularFixture(["AB", "CD", "EF", "GH"]);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const firstCell = gridCell(layout, fixture.cells[0]!.cellKey);
    const finalCell = gridCell(layout, fixture.cells[3]!.cellKey);

    pointer(runtime.canvas, "pointerdown", pointAtOffset(firstCell, 1), 6);
    pointer(runtime.canvas, "pointermove", pointAtOffset(finalCell, 1), 6);
    pointer(runtime.canvas, "pointerup", pointAtOffset(finalCell, 1), 6);
    expectTableSelectionIdentity(
      fixture.editor,
      fixture.tableKey,
      fixture.cells[0]!.cellKey,
      fixture.cells[3]!.cellKey,
    );
    const selectedEditorState = fixture.editor.getEditorState();

    runtime.surface.dispose();
    await runtime.surface.closed;
    const root = document.createElement("div");
    document.body.appendChild(root);
    const dom = attachDomSurface(fixture.editor, { mode: "dom", root });
    cleanups.push(() => dom.dispose());
    await dom.ready;
    // happy-dom delivers MutationObserver callbacks on the next task. Keep the
    // mounted root alive while the official Lexical TableObserver initializes.
    await nextTask();

    expect(root.querySelector("table")).not.toBeNull();
    expect(root.querySelectorAll("tr")).toHaveLength(2);
    expect(root.querySelectorAll("td")).toHaveLength(4);
    expect(root.textContent).toContain("AB");
    expect(root.textContent).toContain("GH");
    expect(fixture.editor.getEditorState()).toBe(selectedEditorState);
    expectTableSelectionIdentity(
      fixture.editor,
      fixture.tableKey,
      fixture.cells[0]!.cellKey,
      fixture.cells[3]!.cellKey,
    );
  });

  it("hits the owner sources across columnSpan and rowSpan geometry", async () => {
    const fixture = createMergedFixture();
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const grid = layout.blocks[0]!.grid!;
    const wide = gridCell(layout, fixture.wide.cellKey);
    const tall = gridCell(layout, fixture.tall.cellKey);

    expect(grid.width).toBe(320);
    expect(grid.columnOffsets).toHaveLength(4);
    expect(grid.columnOffsets[0]).toBe(0);
    expect(grid.columnOffsets[1]).toBeCloseTo(320 / 3);
    expect(grid.columnOffsets[2]).toBeCloseTo((320 / 3) * 2);
    expect(grid.columnOffsets[3]).toBe(320);
    expect(grid.rowOffsets).toHaveLength(3);
    expect(grid.rowOffsets[0]).toBe(0);
    expect(grid.rowOffsets[1]).toBeGreaterThanOrEqual(40);
    expect(grid.rowOffsets[2]).toBeGreaterThan(grid.rowOffsets[1]!);
    expect(grid.cells).toHaveLength(4);
    expect(wide.rect).toMatchObject({
      x: 0,
      y: 0,
      width: grid.columnOffsets[2],
      height: grid.rowOffsets[1],
    });
    expect(tall.rect).toMatchObject({
      x: grid.columnOffsets[2],
      y: 0,
      width: grid.columnOffsets[3]! - grid.columnOffsets[2]!,
      height: grid.rowOffsets[2],
    });

    click(
      runtime.canvas,
      { x: wide.rect.x + wide.rect.width - 4, y: wide.rect.y + 20 },
      4,
    );
    expectCollapsedTextPoint(fixture.editor, fixture.wide.textKey, 4);

    click(
      runtime.canvas,
      { x: tall.rect.x + 50, y: tall.rect.y + tall.rect.height - 4 },
      5,
    );
    expectCollapsedTextPoint(fixture.editor, fixture.tall.textKey, 4);
  });
});

function createRectangularFixture(
  texts: readonly [string, string, string, string],
  visualTheme?: Readonly<Partial<TableVisualTheme>>,
) {
  return createGridFixture(2, 2, texts, visualTheme);
}

function createGridFixture(
  rows: number,
  columns: number,
  texts: readonly string[],
  visualTheme?: Readonly<Partial<TableVisualTheme>>,
) {
  const editor = createTableEditor(visualTheme);
  let tableKey = "";
  let cells: readonly CellFixture[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      tableKey = table.getKey();
      const nextCells: CellFixture[] = [];
      let textIndex = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected a TableRowNode fixture");
        }
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected a TableCellNode fixture");
          }
          nextCells.push({
            cellKey: cell.getKey(),
            textKey: setCellText(cell, texts[textIndex++]!),
          });
        }
      }
      cells = nextCells;
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  return { editor, tableKey, cells };
}

function createMergedFixture() {
  const editor = createTableEditor();
  let tableKey = "";
  let wide: CellFixture = { cellKey: "", textKey: "" };
  let tall: CellFixture = { cellKey: "", textKey: "" };
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(2, 3, false);
      tableKey = table.getKey();
      const firstRow = table.getChildAtIndex(0);
      const secondRow = table.getChildAtIndex(1);
      if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
        throw new Error("expected table rows");
      }
      const wideCell = requireCell(firstRow.getChildAtIndex(0));
      const wideCovered = requireCell(firstRow.getChildAtIndex(1));
      const tallCell = requireCell(firstRow.getChildAtIndex(2));
      const lowerLeft = requireCell(secondRow.getChildAtIndex(0));
      const lowerMiddle = requireCell(secondRow.getChildAtIndex(1));
      const tallCovered = requireCell(secondRow.getChildAtIndex(2));

      wideCell.setColSpan(2);
      wideCovered.remove();
      tallCell.setRowSpan(2);
      tallCovered.remove();
      wide = {
        cellKey: wideCell.getKey(),
        textKey: setCellText(wideCell, "wide"),
      };
      tall = {
        cellKey: tallCell.getKey(),
        textKey: setCellText(tallCell, "tall"),
      };
      setCellText(lowerLeft, "left");
      setCellText(lowerMiddle, "middle");
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  return { editor, tableKey, wide, tall };
}

function createTableEditor(
  visualTheme: Readonly<Partial<TableVisualTheme>> = {},
): TestEditor {
  return createTestEditor(
    configureTableFullTestExtension({
      defaultColumnWidth: 100,
      minimumRowHeight: 40,
      cellPadding: 8,
      minimumLineHeight: 20,
      visualTheme: {
        ...DEFAULT_TABLE_VISUAL_THEME,
        ...visualTheme,
      },
    }),
  );
}

async function attachCanvasRuntime(
  editor: TestEditor,
  cleanups: Array<() => void>,
) {
  const recorder = createCanvasContextRecorder();
  const measuredText: string[] = [];
  const graphicsProvider = createDeterministicCanvasGraphicsProvider({
    measureText(text): number {
      measuredText.push(text);
      return measureText(text);
    },
  });
  cleanups.push(() => graphicsProvider.dispose());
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
      graphicsProvider,
    },
  });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const host = container.firstElementChild;
  const canvas = container.querySelector("canvas");
  const ime = container.querySelector("textarea");
  if (!(host instanceof HTMLElement) || canvas === null || ime === null) {
    throw new Error("expected a mounted Canvas Surface runtime");
  }
  return { recorder, surface, host, canvas, ime, measuredText };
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

function connectedContainer(): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: SURFACE_WIDTH });
  Object.defineProperty(container, "clientHeight", { value: SURFACE_HEIGHT });
  document.body.appendChild(container);
  return container;
}

function tableLayout(editor: TestEditor): DocumentLayout {
  return layoutEditorStateForTest(editor, {
    width: SURFACE_WIDTH,
    padding: 0,
    lineHeight: 24,
    measureText,
  });
}

function gridCell(layout: DocumentLayout, cellKey: string): GridCellLayout {
  const cell = layout.blocks[0]?.grid?.cells.find(
    (candidate) => candidate.source.key === cellKey,
  );
  if (cell === undefined) {
    throw new Error(`expected Canvas grid cell ${cellKey}`);
  }
  return cell;
}

function pointAtOffset(
  cell: GridCellLayout,
  offset: number,
): Readonly<{ x: number; y: number }> {
  const line = cell.blocks[0]?.lines[0];
  if (line === undefined) {
    throw new Error("expected a cell-local text line");
  }
  const block = cell.blocks[0];
  const paragraph = block?.paragraph;
  const origin = block?.paragraphOrigin;
  if (paragraph === undefined || origin === undefined) {
    throw new Error("expected cell-local paragraph geometry");
  }
  const caret = paragraph.caretRect(offset, "downstream");
  return {
    x: origin.x + caret.rect.x,
    y: origin.y + caret.rect.y + caret.rect.height / 2,
  };
}

function click(
  target: HTMLCanvasElement,
  point: Readonly<{ x: number; y: number }>,
  pointerId = 1,
): void {
  pointer(target, "pointerdown", point, pointerId);
  pointer(target, "pointerup", point, pointerId);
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

function compositionEvent(
  type: "compositionstart" | "compositionupdate" | "compositionend",
  data: string,
): CompositionEvent {
  const event = new CompositionEvent(type);
  Object.defineProperty(event, "data", { value: data });
  return event;
}

function key(
  target: HTMLElement,
  value: string,
  shiftKey = false,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: value,
    shiftKey,
  });
  target.dispatchEvent(event);
  return event;
}

async function nextAnimationFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

async function nextTask(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function expectCollapsedTextPoint(
  editor: TestEditor,
  textKey: string,
  offset: number,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if (!$isRangeSelection(selection)) {
      throw new Error("expected a collapsed RangeSelection");
    }
    expect(selection.isCollapsed()).toBe(true);
    expect(selection.focus).toMatchObject({
      key: textKey,
      offset,
      type: "text",
    });
  });
}

function expectTableSelectionIdentity(
  editor: TestEditor,
  tableKey: string,
  anchorCellKey: string,
  focusCellKey: string,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isTableSelection(selection)).toBe(true);
    if (!$isTableSelection(selection)) {
      throw new Error("expected an official TableSelection");
    }
    expect(selection.tableKey).toBe(tableKey);
    expect(selection.anchor.key).toBe(anchorCellKey);
    expect(selection.focus.key).toBe(focusCellKey);
  });
}

function setCellText(cell: TableCellNode, text: string): string {
  const textNode = cell.getFirstDescendant();
  if (!$isTextNode(textNode)) {
    throw new Error("expected an initial cell TextNode");
  }
  textNode.setTextContent(text);
  return textNode.getKey();
}

function requireCell(node: LexicalNode | null): TableCellNode {
  if (!$isTableCellNode(node)) {
    throw new Error("expected a TableCellNode");
  }
  return node;
}

function readNodeText(editor: TestEditor, key: string): string | null {
  return editor
    .getEditorState()
    .read(() => $getNodeByKey(key)?.getTextContent() ?? null);
}
