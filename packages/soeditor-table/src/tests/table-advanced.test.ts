// @vitest-environment happy-dom

import {
  MOVE_TABLE_COLUMN_COMMAND,
  MOVE_TABLE_ROW_COMMAND,
} from "../editing/commands.js";
import {
  $computeTableMapSkipCellCheck,
  $createTableNodeWithDimensions,
  $createTableSelectionFrom,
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
  $isRangeSelection,
  $isTextNode,
  $setCompositionKey,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  COPY_COMMAND,
  CUT_COMMAND,
  CUT_TAG,
  HISTORY_PUSH_TAG,
  KEY_TAB_COMMAND,
  REDO_COMMAND,
  UNDO_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createTestEditor } from "@soeditor/testing";

import {
  APPEND_TABLE_COLUMN_COMMAND,
  APPEND_TABLE_ROW_COMMAND,
  DELETE_TABLE_COLUMN_COMMAND,
  DELETE_TABLE_ROW_COMMAND,
  INSERT_TABLE_COLUMN_COMMAND,
  INSERT_TABLE_ROW_COMMAND,
  MERGE_TABLE_CELLS_COMMAND,
  UNMERGE_TABLE_CELL_COMMAND,
} from "../plugins/editing/index.js";
import {
  SET_TABLE_COLUMN_WIDTHS_COMMAND,
  SET_TABLE_ROW_HEIGHT_COMMAND,
} from "../plugins/resize/index.js";
import {
  NestedTableFullTestExtension,
  TableFullTestExtension,
} from "./test-extensions.js";

interface TableFixture {
  readonly editor: LexicalEditor;
  readonly tableKey: string;
  readonly rowKeys: readonly string[];
  readonly cellKeys: readonly string[];
  readonly textKeys: readonly string[];
}

type DisposableEditor = LexicalEditor & { dispose(): void };

interface TableSnapshot {
  readonly rowCount: number;
  readonly columnCount: number;
  readonly physicalRows: readonly (readonly string[])[];
  readonly cells: readonly {
    readonly key: string;
    readonly text: string;
    readonly rowSpan: number;
    readonly columnSpan: number;
  }[];
  readonly columnWidths: readonly number[] | undefined;
  readonly rowHeights: readonly (number | undefined)[];
}

describe("@soeditor/table advanced commands", () => {
  const editors: DisposableEditor[] = [];

  afterEach(() => {
    while (editors.length > 0) {
      editors.pop()!.dispose();
    }
    document.body.replaceChildren();
  });

  const keep = <T extends DisposableEditor>(editor: T): T => {
    editors.push(editor);
    return editor;
  };

  it("inserts and deletes rows and columns through one selection-owned table", () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectText(fixture.editor, fixture.textKeys[0]!);

    expect(
      dispatchDiscrete(fixture.editor, INSERT_TABLE_ROW_COMMAND, {
        tableKey: fixture.tableKey,
        side: "after",
      }),
    ).toBe(true);
    let snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 3, columnCount: 2 });
    expect(snapshot.physicalRows[1]?.[0]).toBe(
      selectedDirectCellKey(fixture.editor),
    );

    expect(
      dispatchDiscrete(fixture.editor, INSERT_TABLE_COLUMN_COMMAND, {
        tableKey: fixture.tableKey,
        side: "after",
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 3, columnCount: 3 });

    expect(
      dispatchDiscrete(fixture.editor, DELETE_TABLE_COLUMN_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 3, columnCount: 2 });

    expect(
      dispatchDiscrete(fixture.editor, DELETE_TABLE_ROW_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 2, columnCount: 2 });
    expect(snapshot.cells.map((cell) => cell.text).join("")).toContain("ABCD");
    expect(selectedDirectCellKey(fixture.editor)).not.toBeNull();
  });

  it("appends and reorders simple rows and columns through explicit table targets", () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      3,
      ["A", "B", "C", "D", "E", "F"],
    );
    selectText(fixture.editor, fixture.textKeys[0]!);
    fixture.editor.update(
      () => {
        requireTable(fixture.tableKey).setColWidths([80, 100, 120]);
      },
      { discrete: true },
    );

    expect(
      dispatchDiscrete(fixture.editor, MOVE_TABLE_COLUMN_COMMAND, {
        tableKey: fixture.tableKey,
        fromIndex: 0,
        toIndex: 2,
      }),
    ).toBe(true);
    let snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot.cells.map(({ text }) => text)).toEqual([
      "B",
      "C",
      "A",
      "E",
      "F",
      "D",
    ]);
    expect(snapshot.columnWidths).toEqual([100, 120, 80]);
    expect(selectedDirectCellKey(fixture.editor)).toBe(fixture.cellKeys[0]);

    expect(
      dispatchDiscrete(fixture.editor, MOVE_TABLE_ROW_COMMAND, {
        tableKey: fixture.tableKey,
        fromIndex: 0,
        toIndex: 1,
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot.cells.map(({ text }) => text)).toEqual([
      "E",
      "F",
      "D",
      "B",
      "C",
      "A",
    ]);

    expect(
      dispatchDiscrete(fixture.editor, APPEND_TABLE_COLUMN_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(true);
    expect(
      dispatchDiscrete(fixture.editor, APPEND_TABLE_ROW_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 3, columnCount: 4 });
  });

  it("rejects row and column moves when merged cells make reordering ambiguous", () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectTableCells(fixture.editor, fixture.tableKey, 0, 1);
    expect(
      dispatchDiscrete(fixture.editor, MERGE_TABLE_CELLS_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(true);
    const before = documentJSON(fixture.editor);

    expect(
      dispatchDiscrete(fixture.editor, MOVE_TABLE_COLUMN_COMMAND, {
        tableKey: fixture.tableKey,
        fromIndex: 0,
        toIndex: 1,
      }),
    ).toBe(false);
    expect(
      dispatchDiscrete(fixture.editor, MOVE_TABLE_ROW_COMMAND, {
        tableKey: fixture.tableKey,
        fromIndex: 0,
        toIndex: 1,
      }),
    ).toBe(false);
    expect(documentJSON(fixture.editor)).toBe(before);
  });

  it("merges and unmerges a span-aware TableSelection without losing content", () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectTableCells(fixture.editor, fixture.tableKey, 0, 3);

    expect(
      dispatchDiscrete(fixture.editor, MERGE_TABLE_CELLS_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(true);
    let snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 2, columnCount: 2 });
    expect(snapshot.cells).toHaveLength(1);
    expect(snapshot.cells[0]).toMatchObject({ rowSpan: 2, columnSpan: 2 });
    for (const text of ["A", "B", "C", "D"]) {
      expect(snapshot.cells[0]!.text).toContain(text);
    }

    selectFirstTextInCell(fixture.editor, snapshot.cells[0]!.key);
    expect(
      dispatchDiscrete(fixture.editor, UNMERGE_TABLE_CELL_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 2, columnCount: 2 });
    expect(snapshot.cells).toHaveLength(4);
    expect(
      snapshot.cells.every(
        (cell) => cell.rowSpan === 1 && cell.columnSpan === 1,
      ),
    ).toBe(true);
    for (const text of ["A", "B", "C", "D"]) {
      expect(snapshot.cells.map((cell) => cell.text).join("")).toContain(text);
    }
  });

  it("normalizes a rowSpan when deleting an intersecting row", () => {
    const fixture = createRowSpanFixture(
      keep(createTestEditor(TableFullTestExtension)),
    );

    selectText(fixture.editor, fixture.middleRightTextKey);
    expect(
      dispatchDiscrete(fixture.editor, DELETE_TABLE_ROW_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(true);

    const snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 2, columnCount: 2 });
    expect(
      snapshot.cells.find((cell) => cell.key === fixture.spanningCellKey),
    ).toMatchObject({ rowSpan: 1, columnSpan: 1, text: "A" });
    expect(snapshot.cells.map((cell) => cell.text).join("")).toBe("ABEF");
  });

  it("rejects foreign, stale, and readonly structural targets atomically", () => {
    const fixture = createTwoTableFixture(
      keep(createTestEditor(TableFullTestExtension)),
    );
    selectText(fixture.editor, fixture.firstTextKey);
    const before = documentJSON(fixture.editor);
    const beforeSelection = selectionIdentity(fixture.editor);

    expect(
      dispatchDiscrete(fixture.editor, INSERT_TABLE_ROW_COMMAND, {
        tableKey: fixture.secondTableKey,
        side: "after",
      }),
    ).toBe(false);
    expect(
      dispatchDiscrete(fixture.editor, DELETE_TABLE_COLUMN_COMMAND, {
        tableKey: "stale-table-key",
      }),
    ).toBe(false);
    expect(
      dispatchDiscrete(fixture.editor, MERGE_TABLE_CELLS_COMMAND, {
        tableKey: fixture.secondTableKey,
      }),
    ).toBe(false);
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(selectionIdentity(fixture.editor)).toEqual(beforeSelection);

    fixture.editor.setEditable(false);
    expect(
      dispatchDiscrete(fixture.editor, DELETE_TABLE_ROW_COMMAND, {
        tableKey: fixture.firstTableKey,
      }),
    ).toBe(false);
    expect(
      dispatchDiscrete(fixture.editor, UNMERGE_TABLE_CELL_COMMAND, {
        tableKey: fixture.firstTableKey,
      }),
    ).toBe(false);
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(selectionIdentity(fixture.editor)).toEqual(beforeSelection);
  });

  it("rejects durable structure and dimension commands during composition", () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectText(fixture.editor, fixture.textKeys[0]!);
    fixture.editor.update(
      () => {
        $setCompositionKey(fixture.textKeys[0]!);
      },
      { discrete: true },
    );
    expect(fixture.editor.isComposing()).toBe(true);
    const before = documentJSON(fixture.editor);

    expect(
      dispatchDiscrete(fixture.editor, APPEND_TABLE_ROW_COMMAND, {
        tableKey: fixture.tableKey,
      }),
    ).toBe(false);
    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_COLUMN_WIDTHS_COMMAND, {
        tableKey: fixture.tableKey,
        widths: [80, 120],
      }),
    ).toBe(false);
    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_ROW_HEIGHT_COMMAND, {
        tableKey: fixture.tableKey,
        rowKey: fixture.rowKeys[0]!,
        height: 52,
      }),
    ).toBe(false);
    expect(documentJSON(fixture.editor)).toBe(before);

    fixture.editor.update(
      () => {
        $setCompositionKey(null);
      },
      { discrete: true },
    );
  });

  it("commits only validated column widths and directly-owned row heights", () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    const foreign = appendTable(fixture.editor, 1, 2, ["E", "F"]);
    selectText(fixture.editor, fixture.textKeys[0]!);
    const selectionBefore = selectionIdentity(fixture.editor);

    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_COLUMN_WIDTHS_COMMAND, {
        tableKey: fixture.tableKey,
        widths: [80, 120],
      }),
    ).toBe(true);
    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_ROW_HEIGHT_COMMAND, {
        tableKey: fixture.tableKey,
        rowKey: fixture.rowKeys[0]!,
        height: 52,
      }),
    ).toBe(true);
    let snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot.columnWidths).toEqual([80, 120]);
    expect(snapshot.rowHeights[0]).toBe(52);
    expect(selectionIdentity(fixture.editor)).toEqual(selectionBefore);

    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_COLUMN_WIDTHS_COMMAND, {
        tableKey: fixture.tableKey,
        widths: [44, 24],
        resizedColumnIndex: 0,
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot.columnWidths).toEqual([44, 24]);
    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_COLUMN_WIDTHS_COMMAND, {
        tableKey: fixture.tableKey,
        widths: [45, 23.75],
        resizedColumnIndex: 0,
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot.columnWidths).toEqual([45, 24]);
    for (const payload of [
      { widths: [24, 44], resizedColumnIndex: 0 },
      { widths: [44, 23], resizedColumnIndex: 0 },
    ]) {
      expect(
        dispatchDiscrete(fixture.editor, SET_TABLE_COLUMN_WIDTHS_COMMAND, {
          tableKey: fixture.tableKey,
          ...payload,
        }),
      ).toBe(false);
    }

    const validState = documentJSON(fixture.editor);
    for (const widths of [
      [80],
      [80, 0],
      [80, -1],
      [39, 120],
      [80, Number.NaN],
      [80, Number.POSITIVE_INFINITY],
    ]) {
      expect(
        dispatchDiscrete(fixture.editor, SET_TABLE_COLUMN_WIDTHS_COMMAND, {
          tableKey: fixture.tableKey,
          widths,
        }),
      ).toBe(false);
      expect(documentJSON(fixture.editor)).toBe(validState);
    }
    for (const height of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        dispatchDiscrete(fixture.editor, SET_TABLE_ROW_HEIGHT_COMMAND, {
          tableKey: fixture.tableKey,
          rowKey: fixture.rowKeys[0]!,
          height,
        }),
      ).toBe(false);
      expect(documentJSON(fixture.editor)).toBe(validState);
    }
    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_ROW_HEIGHT_COMMAND, {
        tableKey: fixture.tableKey,
        rowKey: foreign.rowKeys[0]!,
        height: 64,
      }),
    ).toBe(false);
    expect(documentJSON(fixture.editor)).toBe(validState);

    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_COLUMN_WIDTHS_COMMAND, {
        tableKey: fixture.tableKey,
        widths: undefined,
      }),
    ).toBe(true);
    expect(
      dispatchDiscrete(fixture.editor, SET_TABLE_ROW_HEIGHT_COMMAND, {
        tableKey: fixture.tableKey,
        rowKey: fixture.rowKeys[0]!,
        height: undefined,
      }),
    ).toBe(true);
    snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot.columnWidths).toBeUndefined();
    expect(snapshot.rowHeights[0]).toBeUndefined();
  });

  it("makes a successful structural mutation one undoable and redoable history step", () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectText(fixture.editor, fixture.textKeys[0]!);
    seedHistoryBoundary(fixture.editor);
    const before = documentJSON(fixture.editor);
    const observedTags: ReadonlySet<string>[] = [];
    const unregister = fixture.editor.registerUpdateListener(({ tags }) => {
      observedTags.push(new Set(tags));
    });

    expect(
      dispatchDiscrete(fixture.editor, INSERT_TABLE_ROW_COMMAND, {
        tableKey: fixture.tableKey,
        side: "after",
      }),
    ).toBe(true);
    const after = documentJSON(fixture.editor);
    expect(after).not.toBe(before);
    expect(
      requireTableSnapshot(fixture.editor, fixture.tableKey).rowCount,
    ).toBe(3);
    expect(observedTags.some((tags) => tags.has(HISTORY_PUSH_TAG))).toBe(true);

    expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    flushEditor(fixture.editor);
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(selectedDirectCellKey(fixture.editor)).toBe(fixture.cellKeys[0]);

    expect(fixture.editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    flushEditor(fixture.editor);
    expect(documentJSON(fixture.editor)).toBe(after);
    expect(
      requireTableSnapshot(fixture.editor, fixture.tableKey).rowCount,
    ).toBe(3);
    unregister();
  });

  it("tabs from a row-spanning final owner into a new logical tail row", () => {
    const fixture = createRowSpanTailFixture(
      keep(createTestEditor(TableFullTestExtension)),
    );
    selectText(fixture.editor, fixture.textKey, 1);
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });

    expect(dispatchDiscrete(fixture.editor, KEY_TAB_COMMAND, event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);

    const snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 3, columnCount: 1 });
    expect(snapshot.physicalRows).toHaveLength(3);
    expect(snapshot.physicalRows[1]).toEqual([]);
    expect(snapshot.physicalRows[2]).toHaveLength(1);
    expect(
      snapshot.cells.find((cell) => cell.key === fixture.spanningCellKey),
    ).toMatchObject({ rowSpan: 2, columnSpan: 1, text: "A" });
    expect(selectedDirectCellKey(fixture.editor)).toBe(
      snapshot.physicalRows[2]?.[0],
    );
  });

  it("uses only directly-owned cells when an outer selection contains a nested table", async () => {
    const fixture = createNestedOwnerFixture(
      keep(createTestEditor(NestedTableFullTestExtension)),
    );
    selectTableCells(fixture.editor, fixture.outerTableKey, 0, 1);
    const { event, transfer } = clipboardEvent("copy");

    expect(dispatchDiscrete(fixture.editor, COPY_COMMAND, event)).toBe(true);
    await flushClipboard(fixture.editor);
    expect(event.defaultPrevented).toBe(true);
    expect(transfer.getData("text/plain")).toContain("outer");
    expect(transfer.getData("text/plain")).toContain("tail");
    expect(transfer.getData("text/html")).toContain("<table");
    expectLexicalTableClipboard(transfer, ["outer", "I1", "I2", "tail"]);

    expect(
      dispatchDiscrete(fixture.editor, MERGE_TABLE_CELLS_COMMAND, {
        tableKey: fixture.outerTableKey,
      }),
    ).toBe(true);
    const snapshot = requireTableSnapshot(
      fixture.editor,
      fixture.outerTableKey,
    );
    expect(snapshot).toMatchObject({ rowCount: 1, columnCount: 2 });
    expect(snapshot.cells).toHaveLength(1);
    expect(snapshot.cells[0]).toMatchObject({ rowSpan: 1, columnSpan: 2 });
    for (const text of ["outer", "I1", "I2", "tail"]) {
      expect(snapshot.cells[0]!.text).toContain(text);
    }
    fixture.editor.getEditorState().read(() => {
      const nested = $getNodeByKey(fixture.innerTableKey);
      expect($isTableNode(nested) && nested.isAttached()).toBe(true);
    });
  });
});

describe("@soeditor/table TableSelection clipboard", () => {
  const editors: DisposableEditor[] = [];

  afterEach(() => {
    while (editors.length > 0) {
      editors.pop()!.dispose();
    }
    document.body.replaceChildren();
  });

  const keep = <T extends DisposableEditor>(editor: T): T => {
    editors.push(editor);
    return editor;
  };

  it("copies a rectangular TableSelection in the standard Lexical MIME formats", async () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectTableCells(fixture.editor, fixture.tableKey, 0, 1);
    const before = documentJSON(fixture.editor);
    const { event, transfer } = clipboardEvent("copy");

    expect(dispatchDiscrete(fixture.editor, COPY_COMMAND, event)).toBe(true);
    await flushClipboard(fixture.editor);

    expect(event.defaultPrevented).toBe(true);
    expect(transfer.getData("text/plain")).toBe("A\tB\n");
    expect(transfer.getData("text/html")).toContain("<table");
    expect(transfer.getData("text/html")).toContain("A");
    expect(transfer.getData("text/html")).not.toContain("C");
    expectLexicalTableClipboard(transfer, ["A", "B"], ["C", "D"]);
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(selectionIdentity(fixture.editor)).toMatchObject({
      kind: "table",
      tableKey: fixture.tableKey,
      anchorKey: fixture.cellKeys[0],
      focusKey: fixture.cellKeys[1],
    });
  });

  it("cuts a partial TableSelection without changing table topology and undoes once", async () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectTableCells(fixture.editor, fixture.tableKey, 0, 1);
    seedHistoryBoundary(fixture.editor);
    const before = documentJSON(fixture.editor);
    const observedTags: ReadonlySet<string>[] = [];
    const unregister = fixture.editor.registerUpdateListener(({ tags }) => {
      observedTags.push(new Set(tags));
    });
    const { event, transfer } = clipboardEvent("cut");

    expect(dispatchDiscrete(fixture.editor, CUT_COMMAND, event)).toBe(true);
    await flushClipboard(fixture.editor);

    expect(event.defaultPrevented).toBe(true);
    expect(transfer.getData("text/plain")).toBe("A\tB\n");
    expect(transfer.getData("text/html")).toContain("<table");
    expectLexicalTableClipboard(transfer, ["A", "B"], ["C", "D"]);
    const snapshot = requireTableSnapshot(fixture.editor, fixture.tableKey);
    expect(snapshot).toMatchObject({ rowCount: 2, columnCount: 2 });
    expect(snapshot.cells.map((cell) => cell.text)).toEqual(["", "", "C", "D"]);
    expect(selectionIdentity(fixture.editor)).toEqual({ kind: "none" });
    expect(observedTags.some((tags) => tags.has(CUT_TAG))).toBe(true);

    expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    flushEditor(fixture.editor);
    expect(documentJSON(fixture.editor)).toBe(before);
    unregister();
  });

  it("cuts a full TableSelection and restores the entire table on undo", async () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectTableCells(fixture.editor, fixture.tableKey, 0, 3);
    seedHistoryBoundary(fixture.editor);
    const before = documentJSON(fixture.editor);
    const { event, transfer } = clipboardEvent("cut");

    expect(dispatchDiscrete(fixture.editor, CUT_COMMAND, event)).toBe(true);
    await flushClipboard(fixture.editor);

    expect(transfer.getData("text/plain")).toBe("A\tB\nC\tD\n");
    expectLexicalTableClipboard(transfer, ["A", "B", "C", "D"]);
    expect(tableSnapshot(fixture.editor, fixture.tableKey)).toBeNull();
    fixture.editor.getEditorState().read(() => {
      expect($getRoot().getChildrenSize()).toBe(1);
      expect($getRoot().getFirstChild()?.getType()).toBe("paragraph");
      expect($isRangeSelection($getSelection())).toBe(true);
    });

    expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    flushEditor(fixture.editor);
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(
      requireTableSnapshot(fixture.editor, fixture.tableKey),
    ).toMatchObject({
      rowCount: 2,
      columnCount: 2,
    });
  });

  it("blocks readonly TableSelection cut before clipboard or history mutation", async () => {
    const fixture = createFixture(
      keep(createTestEditor(TableFullTestExtension)),
      2,
      2,
      ["A", "B", "C", "D"],
    );
    selectTableCells(fixture.editor, fixture.tableKey, 0, 1);
    const before = documentJSON(fixture.editor);
    const beforeSelection = selectionIdentity(fixture.editor);
    fixture.editor.setEditable(false);
    const { event, transfer } = clipboardEvent("cut");

    expect(dispatchDiscrete(fixture.editor, CUT_COMMAND, event)).toBe(true);
    await flushClipboard(fixture.editor);

    expect(transfer.types).toEqual([]);
    expect(documentJSON(fixture.editor)).toBe(before);
    expect(selectionIdentity(fixture.editor)).toEqual(beforeSelection);
  });
});

function createFixture(
  editor: LexicalEditor,
  rows: number,
  columns: number,
  texts: readonly string[],
): TableFixture {
  let fixture: Omit<TableFixture, "editor"> | null = null;
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      const rowKeys: string[] = [];
      const cellKeys: string[] = [];
      const textKeys: string[] = [];
      let textIndex = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected a TableRowNode fixture");
        }
        rowKeys.push(row.getKey());
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected a TableCellNode fixture");
          }
          cellKeys.push(cell.getKey());
          textKeys.push(setCellText(cell, texts[textIndex++] ?? ""));
        }
      }
      $getRoot().clear().append(table);
      fixture = {
        tableKey: table.getKey(),
        rowKeys,
        cellKeys,
        textKeys,
      };
    },
    { discrete: true },
  );
  if (fixture === null) {
    throw new Error("failed to create table fixture");
  }
  const value = fixture as Omit<TableFixture, "editor">;
  return { editor, ...value };
}

function appendTable(
  editor: LexicalEditor,
  rows: number,
  columns: number,
  texts: readonly string[],
): Omit<TableFixture, "editor"> {
  let fixture: Omit<TableFixture, "editor"> | null = null;
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      const rowKeys: string[] = [];
      const cellKeys: string[] = [];
      const textKeys: string[] = [];
      let textIndex = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected an appended TableRowNode fixture");
        }
        rowKeys.push(row.getKey());
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected an appended TableCellNode fixture");
          }
          cellKeys.push(cell.getKey());
          textKeys.push(setCellText(cell, texts[textIndex++] ?? ""));
        }
      }
      $getRoot().append(table);
      fixture = {
        tableKey: table.getKey(),
        rowKeys,
        cellKeys,
        textKeys,
      };
    },
    { discrete: true },
  );
  if (fixture === null) {
    throw new Error("failed to append table fixture");
  }
  return fixture;
}

function createTwoTableFixture(editor: LexicalEditor): {
  readonly editor: LexicalEditor;
  readonly firstTableKey: string;
  readonly secondTableKey: string;
  readonly firstTextKey: string;
} {
  const first = createFixture(editor, 1, 2, ["A", "B"]);
  const second = appendTable(editor, 1, 2, ["C", "D"]);
  return {
    editor,
    firstTableKey: first.tableKey,
    secondTableKey: second.tableKey,
    firstTextKey: first.textKeys[0]!,
  };
}

function createRowSpanFixture(editor: LexicalEditor): {
  readonly editor: LexicalEditor;
  readonly tableKey: string;
  readonly spanningCellKey: string;
  readonly middleRightTextKey: string;
} {
  const fixture = createFixture(editor, 3, 2, ["A", "B", "C", "D", "E", "F"]);
  let spanningCellKey = "";
  let middleRightTextKey = "";
  editor.update(
    () => {
      const table = requireTable(fixture.tableKey);
      const firstRow = table.getChildAtIndex(0);
      const secondRow = table.getChildAtIndex(1);
      if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
        throw new Error("expected rowSpan fixture rows");
      }
      const spanning = requireCell(firstRow.getChildAtIndex(0));
      const covered = requireCell(secondRow.getChildAtIndex(0));
      const middleRight = requireCell(secondRow.getChildAtIndex(1));
      spanning.setRowSpan(2);
      covered.remove();
      spanningCellKey = spanning.getKey();
      const text = middleRight.getFirstDescendant();
      if (!$isTextNode(text)) {
        throw new Error("expected middle-right TextNode");
      }
      middleRightTextKey = text.getKey();
    },
    { discrete: true },
  );
  return {
    editor,
    tableKey: fixture.tableKey,
    spanningCellKey,
    middleRightTextKey,
  };
}

function createRowSpanTailFixture(editor: LexicalEditor): {
  readonly editor: LexicalEditor;
  readonly tableKey: string;
  readonly spanningCellKey: string;
  readonly textKey: string;
} {
  const fixture = createFixture(editor, 2, 1, ["A", "covered"]);
  let spanningCellKey = "";
  editor.update(
    () => {
      const table = requireTable(fixture.tableKey);
      const firstRow = table.getChildAtIndex(0);
      const secondRow = table.getChildAtIndex(1);
      if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
        throw new Error("expected rowSpan tail fixture rows");
      }
      const spanning = requireCell(firstRow.getFirstChild());
      const covered = requireCell(secondRow.getFirstChild());
      spanning.setRowSpan(2);
      covered.remove();
      spanningCellKey = spanning.getKey();
    },
    { discrete: true },
  );
  return {
    editor,
    tableKey: fixture.tableKey,
    spanningCellKey,
    textKey: fixture.textKeys[0]!,
  };
}

function createNestedOwnerFixture(editor: LexicalEditor): {
  readonly editor: LexicalEditor;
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
      setCellText(requireCell(innerRow.getChildAtIndex(0)), "I1");
      setCellText(requireCell(innerRow.getChildAtIndex(1)), "I2");
      outerFirst.append(inner);
      $getRoot().clear().append(outer);

      outerTableKey = outer.getKey();
      innerTableKey = inner.getKey();
    },
    { discrete: true },
  );
  return { editor, outerTableKey, innerTableKey };
}

function setCellText(cell: TableCellNode, text: string): string {
  const textNode = cell.getFirstDescendant();
  if (!$isTextNode(textNode)) {
    throw new Error("expected an initial cell TextNode");
  }
  textNode.setTextContent(text);
  return textNode.getKey();
}

function selectText(editor: LexicalEditor, textKey: string, offset = 0): void {
  editor.update(
    () => {
      const text = $getNodeByKey(textKey);
      if (!$isTextNode(text)) {
        throw new Error(`expected TextNode ${textKey}`);
      }
      text.select(offset, offset);
    },
    { discrete: true },
  );
}

function selectFirstTextInCell(editor: LexicalEditor, cellKey: string): void {
  editor.update(
    () => {
      const cell = $getNodeByKey(cellKey);
      if (!$isTableCellNode(cell)) {
        throw new Error(`expected TableCellNode ${cellKey}`);
      }
      const text = cell.getFirstDescendant();
      if ($isTextNode(text)) {
        text.select(0, 0);
      } else {
        cell.selectStart();
      }
    },
    { discrete: true },
  );
}

function selectTableCells(
  editor: LexicalEditor,
  tableKey: string,
  anchorIndex: number,
  focusIndex: number,
): void {
  editor.update(
    () => {
      const table = requireTable(tableKey);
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

function tableSnapshot(
  editor: LexicalEditor,
  tableKey: string,
): TableSnapshot | null {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      return null;
    }
    const [map] = $computeTableMapSkipCellCheck(table, null, null);
    const physicalRows: string[][] = [];
    const cells: TableSnapshot["cells"][number][] = [];
    const rowHeights: Array<number | undefined> = [];
    for (const row of table.getChildren()) {
      if (!$isTableRowNode(row)) {
        throw new Error("expected snapshot TableRowNode");
      }
      rowHeights.push(row.getHeight());
      const rowCellKeys: string[] = [];
      for (const cell of row.getChildren()) {
        if (!$isTableCellNode(cell)) {
          throw new Error("expected snapshot TableCellNode");
        }
        rowCellKeys.push(cell.getKey());
        cells.push({
          key: cell.getKey(),
          text: cell.getTextContent(),
          rowSpan: cell.getRowSpan(),
          columnSpan: cell.getColSpan(),
        });
      }
      physicalRows.push(rowCellKeys);
    }
    const widths = table.getColWidths();
    return {
      rowCount: map.length,
      columnCount: map[0]?.length ?? 0,
      physicalRows,
      cells,
      columnWidths: widths === undefined ? undefined : [...widths],
      rowHeights,
    };
  });
}

function requireTableSnapshot(
  editor: LexicalEditor,
  tableKey: string,
): TableSnapshot {
  const snapshot = tableSnapshot(editor, tableKey);
  if (snapshot === null) {
    throw new Error(`expected TableNode ${tableKey}`);
  }
  return snapshot;
}

function selectedDirectCellKey(editor: LexicalEditor): string | null {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return null;
    }
    let node = selection.anchor.getNode();
    while (!$isTableCellNode(node)) {
      const parent = node.getParent();
      if (parent === null) {
        return null;
      }
      node = parent;
    }
    return node.getKey();
  });
}

function selectionIdentity(
  editor: LexicalEditor,
): Readonly<Record<string, unknown>> {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    if (selection === null) {
      return { kind: "none" };
    }
    if ($isRangeSelection(selection)) {
      return {
        kind: "range",
        anchorKey: selection.anchor.key,
        anchorOffset: selection.anchor.offset,
        anchorType: selection.anchor.type,
        focusKey: selection.focus.key,
        focusOffset: selection.focus.offset,
        focusType: selection.focus.type,
      };
    }
    const tableSelection = selection as unknown as {
      readonly tableKey?: string;
      readonly anchor: { readonly key: string };
      readonly focus: { readonly key: string };
    };
    return {
      kind: "table",
      tableKey: tableSelection.tableKey,
      anchorKey: tableSelection.anchor.key,
      focusKey: tableSelection.focus.key,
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

function dispatchDiscrete<TPayload>(
  editor: LexicalEditor,
  command: LexicalCommand<TPayload>,
  payload: NoInfer<TPayload>,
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

function flushEditor(editor: LexicalEditor): void {
  editor.read(() => undefined);
}

async function flushClipboard(editor: LexicalEditor): Promise<void> {
  await Promise.resolve();
  flushEditor(editor);
}

function documentJSON(editor: LexicalEditor): string {
  return JSON.stringify(editor.getEditorState().toJSON());
}

function clipboardEvent(type: "copy" | "cut"): {
  readonly event: ClipboardEvent;
  readonly transfer: DataTransfer;
} {
  const transfer = new DataTransfer();
  const event = new ClipboardEvent(type, {
    bubbles: true,
    cancelable: true,
    clipboardData: transfer,
  });
  return { event, transfer };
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
