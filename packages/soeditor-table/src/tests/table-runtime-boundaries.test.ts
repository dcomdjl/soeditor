// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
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
  COMMAND_PRIORITY_BEFORE_HIGH,
  COMMAND_PRIORITY_HIGH,
  defineExtension,
  HISTORY_PUSH_TAG,
  KEY_TAB_COMMAND,
  type CommandListener,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createTestEditor,
  layoutEditorStateForTest,
  type CanvasContextRecorder,
  type DocumentLayout,
} from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { resolveCurrentTableSelection } from "../editing/selection.js";
import {
  configureTableFullTestExtension,
  NestedTableFullTestExtension,
} from "./test-extensions.js";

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

describe("@soeditor/table runtime boundaries", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("creates and copies a readonly TableSelection through a real Canvas Surface drag", async () => {
    const fixture = createRectangularFixture();
    cleanups.push(() => fixture.editor.dispose());
    fixture.editor.setEditable(false);
    const beforeDocument = documentJSON(fixture.editor);
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor);
    const anchorCell = gridCell(layout, fixture.cells[0]!.cellKey);
    const focusCell = gridCell(layout, fixture.cells[3]!.cellKey);

    pointer(runtime.canvas, "pointerdown", pointAtOffset(anchorCell, 0), 11);
    pointer(runtime.canvas, "pointermove", pointAtOffset(focusCell, 1), 11);
    pointer(runtime.canvas, "pointerup", pointAtOffset(focusCell, 1), 11);

    fixture.editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isTableSelection(selection)).toBe(true);
      if (!$isTableSelection(selection)) {
        throw new Error("expected a readonly TableSelection from Canvas drag");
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

    const { event, transfer } = clipboardEvent(runtime.ime, "copy");

    expect(event.defaultPrevented).toBe(true);
    expect(transfer.getData("text/plain")).toBe("A\tB\nC\tD\n");
    const html = transfer.getData("text/html");
    expect(html).toContain("<table");
    for (const text of ["A", "B", "C", "D"]) {
      expect(html).toContain(text);
    }
    const lexical = transfer.getData("application/x-lexical-editor");
    expect(lexical).not.toBe("");
    const payload = JSON.parse(lexical) as {
      readonly namespace?: unknown;
      readonly nodes?: unknown;
    };
    expect(payload.namespace).toBe("soeditor");
    expect(Array.isArray(payload.nodes)).toBe(true);
    const serializedNodes = JSON.stringify(payload.nodes);
    for (const text of ["A", "B", "C", "D"]) {
      expect(serializedNodes).toContain(`"text":${JSON.stringify(text)}`);
    }
    expect(documentJSON(fixture.editor)).toBe(beforeDocument);
  });

  it("keeps one table Tab handler and appends only the inner nested row", async () => {
    const tabHandlers = new Set<CommandListener<KeyboardEvent>>();
    // Observe registrations before the table extensions register their handlers.
    // Lexical puts both priority variants into the same high-priority group.
    const observeTabHandlers = defineExtension({
      name: "@soeditor/table/tests/ObserveTabHandlers",
      build(editor) {
        const register = editor.registerCommand.bind(editor);
        const spy = vi
          .spyOn(editor, "registerCommand")
          .mockImplementation((command, listener, priority) => {
            const release = register(command, listener, priority);
            if (
              command !== KEY_TAB_COMMAND ||
              (priority !== COMMAND_PRIORITY_HIGH &&
                priority !== COMMAND_PRIORITY_BEFORE_HIGH)
            )
              return release;
            tabHandlers.add(listener);
            return () => {
              release();
              tabHandlers.delete(listener);
            };
          });
        cleanups.push(() => spy.mockRestore());
      },
    });
    const editor = createTestEditor(
      observeTabHandlers,
      NestedTableFullTestExtension,
    );
    cleanups.push(() => editor.dispose());
    const fixture = createNestedTabFixture(editor);
    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    await nextTask();

    expect(root.querySelectorAll("table")).toHaveLength(2);
    expect(tabHandlers.size).toBe(1);
    selectText(editor, fixture.innerLastTextKey);
    let historyPushUpdates = 0;
    cleanups.push(
      editor.registerUpdateListener(({ tags }) => {
        if (tags.has(HISTORY_PUSH_TAG)) {
          historyPushUpdates += 1;
        }
      }),
    );
    const beforeInnerRows = directRowCount(editor, fixture.innerTableKey);
    const beforeOuterRows = directRowCount(editor, fixture.outerTableKey);
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    expect(dispatchDiscrete(editor, KEY_TAB_COMMAND, event)).toBe(true);
    editor.read(() => undefined);

    expect(event.defaultPrevented).toBe(true);
    expect(beforeInnerRows).toBe(1);
    expect(directRowCount(editor, fixture.innerTableKey)).toBe(
      beforeInnerRows + 1,
    );
    expect(directRowCount(editor, fixture.outerTableKey)).toBe(beforeOuterRows);
    expect(historyPushUpdates).toBe(1);
    expect(tabHandlers.size).toBe(1);
    expect(selectedTableKey(editor)).toBe(fixture.innerTableKey);

    // happy-dom batches the official TableObserver's MutationObserver on a
    // task. Let it consume the reconciled row while the DOM root is still
    // mounted, then tear the Surface down before afterEach removes that root.
    await nextTask();
    surface.dispose();
    await surface.closed;
    await nextTask();
  });
});

function createRectangularFixture(): {
  readonly editor: TestEditor;
  readonly tableKey: string;
  readonly cells: readonly CellFixture[];
} {
  const editor = createTestEditor(
    configureTableFullTestExtension({
      defaultColumnWidth: 100,
      minimumRowHeight: 40,
      cellPadding: 8,
      minimumLineHeight: 20,
    }),
  );
  let tableKey = "";
  let cells: readonly CellFixture[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(2, 2, false);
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
            textKey: setCellText(cell, ["A", "B", "C", "D"][textIndex++]!),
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

function createNestedTabFixture(editor: LexicalEditor): {
  readonly outerTableKey: string;
  readonly innerTableKey: string;
  readonly innerLastTextKey: string;
} {
  let outerTableKey = "";
  let innerTableKey = "";
  let innerLastTextKey = "";
  editor.update(
    () => {
      const outer = $createTableNodeWithDimensions(1, 2, false);
      const outerRow = outer.getFirstChild();
      if (!$isTableRowNode(outerRow)) {
        throw new Error("expected an outer TableRowNode");
      }
      const outerFirst = requireCell(outerRow.getChildAtIndex(0));
      const outerLast = requireCell(outerRow.getChildAtIndex(1));
      setCellText(outerFirst, "outer");
      setCellText(outerLast, "tail");

      const inner = $createTableNodeWithDimensions(1, 2, false);
      const innerRow = inner.getFirstChild();
      if (!$isTableRowNode(innerRow)) {
        throw new Error("expected an inner TableRowNode");
      }
      setCellText(requireCell(innerRow.getChildAtIndex(0)), "inner-a");
      innerLastTextKey = setCellText(
        requireCell(innerRow.getChildAtIndex(1)),
        "inner-b",
      );
      outerFirst.append(inner);
      $getRoot().clear().append(outer);
      outerTableKey = outer.getKey();
      innerTableKey = inner.getKey();
    },
    { discrete: true },
  );
  return { outerTableKey, innerTableKey, innerLastTextKey };
}

async function attachCanvasRuntime(
  editor: TestEditor,
  cleanups: Array<() => void>,
): Promise<{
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
  const canvas = container.querySelector("canvas");
  const ime = container.querySelector("textarea");
  if (canvas === null || ime === null) {
    throw new Error("expected a mounted Canvas Surface runtime");
  }
  return { canvas, ime };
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
  const block = cell.blocks[0];
  const line = block?.lines[0];
  if (line === undefined) {
    throw new Error("expected a cell-local text line");
  }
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

function pointer(
  target: HTMLCanvasElement,
  type: "pointerdown" | "pointermove" | "pointerup",
  point: Readonly<{ x: number; y: number }>,
  pointerId: number,
): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    cancelable: true,
    clientX: point.x,
    clientY: point.y,
    pointerId,
    pointerType: "mouse",
  });
  target.dispatchEvent(event);
  return event;
}

function clipboardEvent(
  target: HTMLElement,
  type: "copy",
): { readonly event: ClipboardEvent; readonly transfer: DataTransfer } {
  const transfer = new DataTransfer();
  const event = new ClipboardEvent(type, {
    bubbles: true,
    cancelable: true,
    clipboardData: transfer,
  });
  target.dispatchEvent(event);
  return { event, transfer };
}

function dispatchDiscrete<T>(
  editor: LexicalEditor,
  command: Parameters<LexicalEditor["dispatchCommand"]>[0],
  payload: T,
): boolean {
  let handled = false;
  editor.update(
    () => {
      handled = editor.dispatchCommand(command, payload);
    },
    { discrete: true },
  );
  return handled;
}

function directRowCount(editor: LexicalEditor, tableKey: string): number {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error(`expected TableNode ${tableKey}`);
    }
    return table.getChildrenSize();
  });
}

function selectedTableKey(editor: LexicalEditor): string | null {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return null;
    }
    for (
      let node: LexicalNode | null = selection.anchor.getNode();
      node !== null;
      node = node.getParent()
    ) {
      if ($isTableNode(node)) {
        return node.getKey();
      }
    }
    return null;
  });
}

function selectText(editor: LexicalEditor, textKey: string): void {
  editor.update(
    () => {
      const text = $getNodeByKey(textKey);
      if (!$isTextNode(text)) {
        throw new Error(`expected TextNode ${textKey}`);
      }
      text.select(text.getTextContentSize(), text.getTextContentSize());
    },
    { discrete: true },
  );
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

function documentJSON(editor: LexicalEditor): string {
  return JSON.stringify(editor.getEditorState().toJSON());
}

async function nextTask(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}
