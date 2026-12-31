// @vitest-environment happy-dom

import {
  $computeTableMapSkipCellCheck,
  $createTableNodeWithDimensions,
  $createTableSelectionFrom,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  $isTableSelection,
  type TableCellNode,
  type TableNode,
} from "@lexical/table";
import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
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
  NestedTableFullTestExtension,
  TableFullTestExtension,
} from "./test-extensions.js";
import { APPEND_TABLE_COLUMN_COMMAND } from "../editing/commands.js";

const SURFACE_WIDTH = 520;
const SURFACE_HEIGHT = 360;
const measureText = (text: string): number => text.length * 8;

type DisposableEditor = LexicalEditor & { dispose(): void };
type BlockLayout = DocumentLayout["blocks"][number];
type GridCellLayout = NonNullable<BlockLayout["grid"]>["cells"][number];

interface FlatFixture {
  readonly editor: DisposableEditor;
  readonly tableKey: string;
  readonly cellKeys: readonly string[];
  readonly textKeys: readonly string[];
}

describe("@soeditor/table advanced Canvas interaction", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("adds exactly one row on forward Tab from the last cell and shares history", async () => {
    const fixture = createFlatFixture(
      createTestEditor(TableFullTestExtension),
      1,
      2,
      ["A", "B"],
    );
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const lastCell = requireGridCell(
      tableLayout(fixture.editor),
      fixture.cellKeys[1]!,
    );

    click(runtime.canvas, pointAtOffset(lastCell, 1));
    seedHistoryBoundary(fixture.editor);
    const before = documentJSON(fixture.editor);
    const tab = key(runtime.host, "Tab");

    expect(tab.defaultPrevented).toBe(true);
    let shape = requireTableShape(fixture.editor, fixture.tableKey);
    expect(shape).toMatchObject({ rows: 2, columns: 2 });
    expect(selectedDirectCellKey(fixture.editor)).toBe(
      shape.rowCellKeys[1]?.[0],
    );

    expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    flushEditor(fixture.editor);
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(requireTableShape(fixture.editor, fixture.tableKey)).toMatchObject({
      rows: 1,
      columns: 2,
    });

    expect(fixture.editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    flushEditor(fixture.editor);
    shape = requireTableShape(fixture.editor, fixture.tableKey);
    expect(shape).toMatchObject({ rows: 2, columns: 2 });
    expect(selectedDirectCellKey(fixture.editor)).toBe(
      shape.rowCellKeys[1]?.[0],
    );
  });

  it("navigates existing cells and exits backward from the first cell without changing structure", async () => {
    const fixture = createFlatFixture(
      createTestEditor(TableFullTestExtension),
      1,
      2,
      ["A", "B"],
    );
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const firstCell = requireGridCell(
      tableLayout(fixture.editor),
      fixture.cellKeys[0]!,
    );
    const before = documentJSON(fixture.editor);

    click(runtime.canvas, pointAtOffset(firstCell, 1));
    expect(key(runtime.host, "Tab").defaultPrevented).toBe(true);
    expect(selectedDirectCellKey(fixture.editor)).toBe(fixture.cellKeys[1]);
    expect(requireTableShape(fixture.editor, fixture.tableKey).rows).toBe(1);

    click(runtime.canvas, pointAtOffset(firstCell, 0), 2);
    expect(key(runtime.host, "Tab", { shiftKey: true }).defaultPrevented).toBe(
      true,
    );
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(selectedDirectCellKey(fixture.editor)).toBeNull();
  });

  it("does not add a row from readonly or composing Canvas input", async () => {
    const fixture = createFlatFixture(
      createTestEditor(TableFullTestExtension),
      1,
      2,
      ["A", "B"],
    );
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const lastCell = requireGridCell(
      tableLayout(fixture.editor),
      fixture.cellKeys[1]!,
    );
    click(runtime.canvas, pointAtOffset(lastCell, 1));
    const before = documentJSON(fixture.editor);

    fixture.editor.setEditable(false);
    key(runtime.host, "Tab");
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(requireTableShape(fixture.editor, fixture.tableKey).rows).toBe(1);

    fixture.editor.setEditable(true);
    key(runtime.host, "Tab", { isComposing: true });
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(requireTableShape(fixture.editor, fixture.tableKey).rows).toBe(1);
  });

  it("grows only the closest inner table on last-cell Tab", async () => {
    const fixture = createNestedFixture(
      createTestEditor(NestedTableFullTestExtension),
    );
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const innerLast = requireGridCell(
      tableLayout(fixture.editor),
      fixture.innerCellKeys[1]!,
    );

    click(runtime.canvas, pointAtOffset(innerLast, 1));
    expect(selectedDirectCellKey(fixture.editor)).toBe(
      fixture.innerCellKeys[1],
    );
    expect(key(runtime.host, "Tab").defaultPrevented).toBe(true);

    expect(
      requireTableShape(fixture.editor, fixture.innerTableKey),
    ).toMatchObject({
      rows: 2,
      columns: 2,
    });
    expect(
      requireTableShape(fixture.editor, fixture.outerTableKey),
    ).toMatchObject({
      rows: 1,
      columns: 2,
    });
    const innerShape = requireTableShape(fixture.editor, fixture.innerTableKey);
    expect(selectedDirectCellKey(fixture.editor)).toBe(
      innerShape.rowCellKeys[1]?.[0],
    );
  });

  it("relayouts the enclosing table when an inner table appends a column", () => {
    const fixture = createNestedFixture(
      createTestEditor(NestedTableFullTestExtension),
    );
    cleanups.push(() => fixture.editor.dispose());
    const before = tableLayout(fixture.editor);
    const beforeOuter = requireGridBlock(before, fixture.outerTableKey);
    const beforeInner = requireGridBlock(before, fixture.innerTableKey);
    const beforeOuterCell = requireGridCell(before, fixture.outerCellKeys[0]);
    expect(beforeOuterCell.contentRect.width).toBeGreaterThanOrEqual(
      beforeInner.grid!.width,
    );

    expect(
      fixture.editor.dispatchCommand(APPEND_TABLE_COLUMN_COMMAND, {
        tableKey: fixture.innerTableKey,
      }),
    ).toBe(true);
    flushEditor(fixture.editor);

    const after = tableLayout(fixture.editor);
    const afterOuter = requireGridBlock(after, fixture.outerTableKey);
    const afterInner = requireGridBlock(after, fixture.innerTableKey);
    const afterOuterCell = requireGridCell(after, fixture.outerCellKeys[0]);
    expect(afterInner.grid!.width).toBe(beforeInner.grid!.width);
    expect(afterOuter.grid!.width).toBe(beforeOuter.grid!.width);
    expect(afterInner.grid!.columnOffsets).toHaveLength(
      beforeInner.grid!.columnOffsets.length + 1,
    );
    expect(afterOuterCell.contentRect.width).toBeGreaterThanOrEqual(
      afterInner.grid!.width,
    );
    fixture.editor.getEditorState().read(() => {
      const outerTable = $getNodeByKey(fixture.outerTableKey);
      const innerTable = $getNodeByKey(fixture.innerTableKey);
      expect($isTableNode(outerTable)).toBe(true);
      if ($isTableNode(outerTable)) {
        expect(outerTable.getColWidths()).toBeUndefined();
      }
      expect($isTableNode(innerTable)).toBe(true);
      if ($isTableNode(innerTable)) {
        expect(innerTable.getColWidths()).toBeUndefined();
      }
    });
  });

  it("locks a nested drag to the pointerdown grid scope", async () => {
    const fixture = createNestedFixture(
      createTestEditor(NestedTableFullTestExtension),
    );
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    let layout = tableLayout(fixture.editor);
    const outerSecond = requireGridCell(layout, fixture.outerCellKeys[1]!);
    const innerFirst = requireGridCell(layout, fixture.innerCellKeys[0]!);

    pointer(runtime.canvas, "pointerdown", pointAtOffset(outerSecond, 1), 4);
    pointer(runtime.canvas, "pointermove", pointAtOffset(innerFirst, 1), 4);
    pointer(runtime.canvas, "pointerup", pointAtOffset(innerFirst, 1), 4);
    expectTableSelection(
      fixture.editor,
      fixture.outerTableKey,
      fixture.outerCellKeys[1]!,
      fixture.outerCellKeys[0]!,
    );

    layout = tableLayout(fixture.editor);
    const refreshedInnerFirst = requireGridCell(
      layout,
      fixture.innerCellKeys[0]!,
    );
    const refreshedOuterSecond = requireGridCell(
      layout,
      fixture.outerCellKeys[1]!,
    );
    pointer(
      runtime.canvas,
      "pointerdown",
      pointAtOffset(refreshedInnerFirst, 1),
      5,
    );
    pointer(
      runtime.canvas,
      "pointermove",
      pointAtOffset(refreshedOuterSecond, 1),
      5,
    );
    pointer(
      runtime.canvas,
      "pointerup",
      pointAtOffset(refreshedOuterSecond, 1),
      5,
    );
    fixture.editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(nearestCellKey(selection.anchor.getNode())).toBe(
          fixture.innerCellKeys[0],
        );
      }
    });
  });

  it("routes a Canvas TableSelection cut through the standard clipboard bridge", async () => {
    const fixture = createFlatFixture(
      createTestEditor(TableFullTestExtension),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    cleanups.push(() => fixture.editor.dispose());
    selectTableCells(fixture.editor, fixture.tableKey, 0, 1);
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const transfer = new DataTransfer();
    const event = new ClipboardEvent("cut", {
      bubbles: true,
      cancelable: true,
      clipboardData: transfer,
    });

    runtime.ime.dispatchEvent(event);
    await Promise.resolve();
    flushEditor(fixture.editor);

    expect(event.defaultPrevented).toBe(true);
    expect(transfer.getData("text/plain")).toBe("A\tB\n");
    expect(transfer.getData("text/html")).toContain("<table");
    expectLexicalTableClipboard(transfer, ["A", "B"], ["C", "D"]);
    expect(
      requireTableShape(fixture.editor, fixture.tableKey).cellTexts,
    ).toEqual(["", "", "C", "D"]);
  });
});

function createFlatFixture(
  editor: DisposableEditor,
  rows: number,
  columns: number,
  texts: readonly string[],
): FlatFixture {
  let tableKey = "";
  let cellKeys: readonly string[] = [];
  let textKeys: readonly string[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      tableKey = table.getKey();
      const nextCellKeys: string[] = [];
      const nextTextKeys: string[] = [];
      let index = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected flat fixture TableRowNode");
        }
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected flat fixture TableCellNode");
          }
          nextCellKeys.push(cell.getKey());
          nextTextKeys.push(setCellText(cell, texts[index++] ?? ""));
        }
      }
      cellKeys = nextCellKeys;
      textKeys = nextTextKeys;
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  return { editor, tableKey, cellKeys, textKeys };
}

function createNestedFixture(editor: DisposableEditor): {
  readonly editor: DisposableEditor;
  readonly outerTableKey: string;
  readonly outerCellKeys: readonly [string, string];
  readonly innerTableKey: string;
  readonly innerCellKeys: readonly [string, string];
} {
  let outerTableKey = "";
  let outerCellKeys: readonly [string, string] = ["", ""];
  let innerTableKey = "";
  let innerCellKeys: readonly [string, string] = ["", ""];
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
      const innerFirst = requireCell(innerRow.getChildAtIndex(0));
      const innerSecond = requireCell(innerRow.getChildAtIndex(1));
      setCellText(innerFirst, "I1");
      setCellText(innerSecond, "I2");
      outerFirst.append(inner);
      $getRoot().clear().append(outer);

      outerTableKey = outer.getKey();
      outerCellKeys = [outerFirst.getKey(), outerSecond.getKey()];
      innerTableKey = inner.getKey();
      innerCellKeys = [innerFirst.getKey(), innerSecond.getKey()];
    },
    { discrete: true },
  );
  return {
    editor,
    outerTableKey,
    outerCellKeys,
    innerTableKey,
    innerCellKeys,
  };
}

async function attachCanvasRuntime(
  editor: LexicalEditor,
  cleanups: Array<() => void>,
): Promise<{
  readonly host: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly ime: HTMLTextAreaElement;
}> {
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
  return { host, canvas, ime };
}

function tableLayout(editor: LexicalEditor): DocumentLayout {
  return layoutEditorStateForTest(editor, {
    width: SURFACE_WIDTH,
    padding: 0,
    lineHeight: 24,
    measureText,
  });
}

function requireGridCell(
  layout: DocumentLayout,
  cellKey: string,
): GridCellLayout {
  const cell = findGridCell(layout.blocks, cellKey);
  if (cell === null) {
    throw new Error(`expected Canvas grid cell ${cellKey}`);
  }
  return cell;
}

function requireGridBlock(
  layout: DocumentLayout,
  blockKey: string,
): BlockLayout {
  const block = findGridBlock(layout.blocks, blockKey);
  if (block === null) {
    throw new Error(`expected Canvas grid block ${blockKey}`);
  }
  return block;
}

function findGridBlock(
  blocks: readonly BlockLayout[],
  blockKey: string,
): BlockLayout | null {
  for (const block of blocks) {
    if (block.key === blockKey && block.grid !== undefined) {
      return block;
    }
    for (const cell of block.grid?.cells ?? []) {
      const nested = findGridBlock(cell.blocks, blockKey);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
}

function findGridCell(
  blocks: readonly BlockLayout[],
  cellKey: string,
): GridCellLayout | null {
  for (const block of blocks) {
    for (const cell of block.grid?.cells ?? []) {
      if (cell.source.key === cellKey) {
        return cell;
      }
      const nested = findGridCell(cell.blocks, cellKey);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
}

function pointAtOffset(
  cell: GridCellLayout,
  offset: number,
): Readonly<{ x: number; y: number }> {
  const editable = firstEditableBlock(cell.blocks);
  const line = editable?.lines[0];
  if (line === undefined) {
    throw new Error("expected a cell-local text line");
  }
  const paragraph = editable?.paragraph;
  const origin = editable?.paragraphOrigin;
  if (paragraph === undefined || origin === undefined) {
    throw new Error("expected cell-local paragraph geometry");
  }
  const caret = paragraph.caretRect(offset, "downstream");
  return {
    x: origin.x + caret.rect.x,
    y: origin.y + caret.rect.y + caret.rect.height / 2,
  };
}

function firstEditableBlock(
  blocks: readonly BlockLayout[],
): BlockLayout | null {
  for (const block of blocks) {
    if (block.grid === undefined) {
      return block;
    }
    for (const cell of block.grid.cells) {
      const nested = firstEditableBlock(cell.blocks);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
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

function key(
  target: HTMLElement,
  value: string,
  options: { readonly shiftKey?: boolean; readonly isComposing?: boolean } = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: value,
    shiftKey: options.shiftKey ?? false,
  });
  if (options.isComposing === true) {
    Object.defineProperty(event, "isComposing", { value: true });
  }
  target.dispatchEvent(event);
  return event;
}

function setCellText(cell: TableCellNode, text: string): string {
  const textNode = cell.getFirstDescendant();
  if (!$isTextNode(textNode)) {
    throw new Error("expected an initial cell TextNode");
  }
  textNode.setTextContent(text);
  return textNode.getKey();
}

function selectTableCells(
  editor: LexicalEditor,
  tableKey: string,
  anchorIndex: number,
  focusIndex: number,
): void {
  editor.update(
    () => {
      const table = $getNodeByKey(tableKey);
      if (!$isTableNode(table)) {
        throw new Error(`expected TableNode ${tableKey}`);
      }
      const cells = directCells(table);
      const anchor = cells[anchorIndex];
      const focus = cells[focusIndex];
      if (anchor === undefined || focus === undefined) {
        throw new Error("table selection fixture index is out of range");
      }
      $setSelection($createTableSelectionFrom(table, anchor, focus));
    },
    { discrete: true },
  );
}

function directCells(table: TableNode): TableCellNode[] {
  const cells: TableCellNode[] = [];
  for (const row of table.getChildren()) {
    if (!$isTableRowNode(row)) {
      throw new Error("expected direct TableRowNode");
    }
    for (const cell of row.getChildren()) {
      if (!$isTableCellNode(cell)) {
        throw new Error("expected direct TableCellNode");
      }
      cells.push(cell);
    }
  }
  return cells;
}

function requireTableShape(
  editor: LexicalEditor,
  tableKey: string,
): {
  readonly rows: number;
  readonly columns: number;
  readonly rowCellKeys: readonly (readonly string[])[];
  readonly cellTexts: readonly string[];
} {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error(`expected TableNode ${tableKey}`);
    }
    const [map] = $computeTableMapSkipCellCheck(table, null, null);
    const rowCellKeys: string[][] = [];
    const cellTexts: string[] = [];
    for (const row of table.getChildren()) {
      if (!$isTableRowNode(row)) {
        throw new Error("expected shape TableRowNode");
      }
      const keys: string[] = [];
      for (const cell of row.getChildren()) {
        if (!$isTableCellNode(cell)) {
          throw new Error("expected shape TableCellNode");
        }
        keys.push(cell.getKey());
        cellTexts.push(cell.getTextContent());
      }
      rowCellKeys.push(keys);
    }
    return {
      rows: map.length,
      columns: map[0]?.length ?? 0,
      rowCellKeys,
      cellTexts,
    };
  });
}

function selectedDirectCellKey(editor: LexicalEditor): string | null {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return null;
    }
    return nearestCellKey(selection.anchor.getNode());
  });
}

function nearestCellKey(
  node: ReturnType<TableNode["getFirstChild"]>,
): string | null {
  let current = node;
  while (current !== null) {
    if ($isTableCellNode(current)) {
      return current.getKey();
    }
    current = current.getParent();
  }
  return null;
}

function expectTableSelection(
  editor: LexicalEditor,
  tableKey: string,
  anchorCellKey: string,
  focusCellKey: string,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isTableSelection(selection)).toBe(true);
    if ($isTableSelection(selection)) {
      expect(selection.tableKey).toBe(tableKey);
      expect(selection.anchor.key).toBe(anchorCellKey);
      expect(selection.focus.key).toBe(focusCellKey);
    }
  });
}

function requireCell(
  node: ReturnType<TableNode["getFirstChild"]>,
): TableCellNode {
  if (!$isTableCellNode(node)) {
    throw new Error("expected TableCellNode");
  }
  return node;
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

function expectLexicalTableClipboard(
  transfer: DataTransfer,
  includedTexts: readonly string[],
  excludedTexts: readonly string[] = [],
): void {
  const raw = transfer.getData("application/x-lexical-editor");
  expect(raw).not.toBe("");
  const payload = JSON.parse(raw) as {
    readonly namespace?: unknown;
    readonly nodes?: unknown;
  };
  expect(payload.namespace).toBe("soeditor");
  expect(Array.isArray(payload.nodes)).toBe(true);
  if (!Array.isArray(payload.nodes)) {
    throw new Error("expected Lexical clipboard nodes array");
  }
  expect(payload.nodes.length).toBeGreaterThan(0);
  expect(
    payload.nodes.some(
      (node) =>
        node !== null &&
        typeof node === "object" &&
        "type" in node &&
        node.type === "table",
    ),
  ).toBe(true);
  const serialized = JSON.stringify(payload.nodes);
  for (const text of includedTexts) {
    expect(serialized).toContain(`"text":${JSON.stringify(text)}`);
  }
  for (const text of excludedTexts) {
    expect(serialized).not.toContain(`"text":${JSON.stringify(text)}`);
  }
}
