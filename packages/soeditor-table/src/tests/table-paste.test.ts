// @vitest-environment happy-dom

import {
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
  $isTextNode,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  COPY_COMMAND,
  HISTORY_PUSH_TAG,
  PASTE_COMMAND,
  PASTE_TAG,
  setDOMUnmanaged,
  UNDO_COMMAND,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createTestEditor,
  type CanvasContextRecorder,
} from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { TableFullTestExtension } from "./test-extensions.js";

const MIME_TYPES = [
  "application/x-lexical-editor",
  "text/html",
  "text/plain",
] as const;
const SOURCE_TEXTS = ["A", "B"] as const;
const DESTINATION_TEXTS = ["one", "two", "three", "four"] as const;
const PASTED_TEXTS = ["A", "B", "three", "four"] as const;
const SURFACE_WIDTH = 420;
const SURFACE_HEIGHT = 280;

type ClipboardMimeType = (typeof MIME_TYPES)[number];
type DisposableEditor = LexicalEditor & { dispose(): void };

interface TableFixture {
  readonly editor: DisposableEditor;
  readonly tableKey: string;
  readonly cellKeys: readonly string[];
}

describe("@soeditor/table TableSelection clipboard", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  for (const mimeType of MIME_TYPES) {
    it(`pastes ${mimeType} through the headless PASTE_COMMAND table path`, () => {
      const transfer = copySourceAs(mimeType, cleanups);
      const fixture = keepFixture(
        createFixture(
          createTestEditor(TableFullTestExtension),
          DESTINATION_TEXTS,
        ),
        cleanups,
      );
      selectCells(fixture, 0, 1);
      seedHistoryBoundary(fixture.editor);
      const before = documentJSON(fixture.editor);
      const tags: ReadonlySet<string>[] = [];
      cleanups.push(
        fixture.editor.registerUpdateListener(({ tags: updateTags }) => {
          tags.push(new Set(updateTags));
        }),
      );
      const event = pasteEvent(transfer);

      expect(fixture.editor.dispatchCommand(PASTE_COMMAND, event)).toBe(true);
      flushEditor(fixture.editor);

      expect(event.defaultPrevented).toBe(true);
      expect(readCellTexts(fixture)).toEqual(PASTED_TEXTS);
      expect(tags.some((updateTags) => updateTags.has(PASTE_TAG))).toBe(true);

      expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(
        true,
      );
      flushEditor(fixture.editor);
      expect(documentJSON(fixture.editor)).toBe(before);
    });
  }

  it("expands a reverse selection across an intervening merged cell", () => {
    const fixture = keepFixture(
      createFixture(
        createTestEditor(TableFullTestExtension),
        ["A", "B", "C", "D", "", "F"],
        2,
        3,
      ),
      cleanups,
    );
    const { editor } = fixture;
    editor.update(
      () => {
        const spanning = $getNodeByKey(fixture.cellKeys[1]!);
        if (!$isTableCellNode(spanning)) throw new Error("expected cell B");
        spanning.setRowSpan(2);
        $getNodeByKey(fixture.cellKeys[4]!)!.remove();
      },
      { discrete: true },
    );
    // The endpoints F and D are both in the second row. B spans both rows.
    selectCells(fixture, 4, 3);
    const transfer = new DataTransfer();
    const event = new ClipboardEvent("copy", {
      clipboardData: transfer,
      cancelable: true,
    });
    expect(editor.dispatchCommand(COPY_COMMAND, event)).toBe(true);
    expect(transfer.getData("text/plain")).toBe("A\tB\tC\nD\tF\n");
  });

  it.each([
    ["copy", "input"],
    ["cut", "input"],
    ["paste", "input"],
    ["copy", "document"],
    ["paste", "document"],
  ] as const)(
    "leaves %s on the %s to the focused embedded input with a table selected",
    async (type, target) => {
      const fixture = keepFixture(
        createFixture(
          createTestEditor(TableFullTestExtension),
          DESTINATION_TEXTS,
        ),
        cleanups,
      );
      const { editor } = fixture;
      const root = connectedContainer();
      const surface = attachDomSurface(editor, { mode: "dom", root });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      root.focus();
      selectAllCells(fixture);
      const input = document.createElement("input");
      setDOMUnmanaged(input);
      root.querySelector("td")!.append(input);
      input.focus();
      expect(
        editor.read("latest", () => $isTableSelection($getSelection())),
      ).toBe(true);
      const before = documentJSON(editor);
      const transfer = new DataTransfer();
      if (type === "paste") transfer.setData("text/plain", "input text");
      const event = new ClipboardEvent(type, {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      });
      (target === "input" ? input : document).dispatchEvent(event);
      flushEditor(editor);
      expect(event.defaultPrevented).toBe(false);
      expect(documentJSON(editor)).toBe(before);
      expect(transfer.getData("text/plain")).toBe(
        type === "paste" ? "input text" : "",
      );
    },
  );

  it("forwards a document-level DOM TableSelection paste exactly once", async () => {
    const transfer = copySourceAs("application/x-lexical-editor", cleanups);
    const fixture = keepFixture(
      createFixture(
        createTestEditor(TableFullTestExtension),
        DESTINATION_TEXTS,
      ),
      cleanups,
    );
    const root = document.createElement("div");
    document.body.append(root);
    const surface = attachDomSurface(fixture.editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    root.focus();
    selectCells(fixture, 0, 1);
    let pasteCommands = 0;
    cleanups.push(
      fixture.editor.registerCommand(
        PASTE_COMMAND,
        () => {
          pasteCommands += 1;
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    const event = pasteEvent(transfer);

    document.dispatchEvent(event);
    await nextTask();
    flushEditor(fixture.editor);

    expect(event.defaultPrevented).toBe(true);
    expect(pasteCommands).toBe(1);
    expect(readCellTexts(fixture)).toEqual(PASTED_TEXTS);
  });

  for (const mimeType of MIME_TYPES) {
    it(`routes Canvas ${mimeType} paste through the same PASTE_COMMAND`, async () => {
      const transfer = copySourceAs(mimeType, cleanups);
      const fixture = keepFixture(
        createFixture(
          createTestEditor(TableFullTestExtension),
          DESTINATION_TEXTS,
        ),
        cleanups,
      );
      selectCells(fixture, 0, 1);
      const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
      let pasteCommands = 0;
      cleanups.push(
        fixture.editor.registerCommand(
          PASTE_COMMAND,
          () => {
            pasteCommands += 1;
            return false;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
      );
      const event = pasteEvent(transfer);

      runtime.ime.dispatchEvent(event);
      flushEditor(fixture.editor);

      expect(event.defaultPrevented).toBe(true);
      expect(pasteCommands).toBe(1);
      expect(readCellTexts(fixture)).toEqual(PASTED_TEXTS);
    });
  }
});

function createFixture(
  editor: DisposableEditor,
  texts: readonly string[],
  rows = 2,
  columns = 2,
): TableFixture {
  let tableKey = "";
  let cellKeys: readonly string[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      tableKey = table.getKey();
      const nextCellKeys: string[] = [];
      let index = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected TableRowNode fixture");
        }
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected TableCellNode fixture");
          }
          setCellText(cell, texts[index++] ?? "");
          nextCellKeys.push(cell.getKey());
        }
      }
      cellKeys = nextCellKeys;
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  return { cellKeys, editor, tableKey };
}

function keepFixture(
  fixture: TableFixture,
  cleanups: Array<() => void>,
): TableFixture {
  cleanups.push(() => fixture.editor.dispose());
  return fixture;
}

function copySourceAs(
  mimeType: ClipboardMimeType,
  cleanups: Array<() => void>,
): DataTransfer {
  const source = keepFixture(
    createFixture(createTestEditor(TableFullTestExtension), SOURCE_TEXTS, 1, 2),
    cleanups,
  );
  selectAllCells(source);
  const completeTransfer = new DataTransfer();
  const event = new ClipboardEvent("copy", {
    bubbles: true,
    cancelable: true,
    clipboardData: completeTransfer,
  });
  expect(source.editor.dispatchCommand(COPY_COMMAND, event)).toBe(true);
  flushEditor(source.editor);
  const value = completeTransfer.getData(mimeType);
  expect(value).not.toBe("");
  const isolated = new DataTransfer();
  isolated.setData(mimeType, value);
  return isolated;
}

function selectAllCells(fixture: TableFixture): void {
  selectCells(fixture, 0, fixture.cellKeys.length - 1);
}

function selectCells(
  fixture: TableFixture,
  anchorIndex: number,
  focusIndex: number,
): void {
  fixture.editor.update(
    () => {
      const table = $getNodeByKey(fixture.tableKey);
      if (!$isTableNode(table)) {
        throw new Error(`expected TableNode ${fixture.tableKey}`);
      }
      const cells = directCells(table);
      const anchor = cells[anchorIndex];
      const focus = cells[focusIndex];
      if (anchor === undefined || focus === undefined) {
        throw new Error("expected table cells");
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

function readCellTexts(fixture: TableFixture): readonly string[] {
  return fixture.editor.getEditorState().read(() => {
    const table = $getNodeByKey(fixture.tableKey);
    if (!$isTableNode(table)) {
      throw new Error(`expected TableNode ${fixture.tableKey}`);
    }
    return directCells(table).map((cell) => cell.getTextContent());
  });
}

function setCellText(cell: TableCellNode, text: string): void {
  const textNode = cell.getFirstDescendant();
  if (!$isTextNode(textNode)) {
    throw new Error("expected initial cell TextNode");
  }
  textNode.setTextContent(text);
}

function pasteEvent(transfer: DataTransfer): ClipboardEvent {
  return new ClipboardEvent("paste", {
    bubbles: true,
    cancelable: true,
    clipboardData: transfer,
  });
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

async function nextTask(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function attachCanvasRuntime(
  editor: LexicalEditor,
  cleanups: Array<() => void>,
): Promise<{ readonly ime: HTMLTextAreaElement }> {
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
  const ime = container.querySelector("textarea");
  if (ime === null) {
    throw new Error("expected Canvas IME textarea");
  }
  return { ime };
}

function connectedContainer(): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: SURFACE_WIDTH });
  Object.defineProperty(container, "clientHeight", { value: SURFACE_HEIGHT });
  document.body.append(container);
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
