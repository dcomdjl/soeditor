// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import { createTestEditor } from "@soeditor/testing";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $setCompositionKey,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  UNDO_COMMAND,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import {
  $appendTableCellBatch,
  $getTableBatchInsertState,
  BATCH_INSERT_TABLE_CELLS_COMMAND,
  createTableBatchInsertNamePlan,
  registerTableBatchInsertCommands,
  type BatchInsertTableCellsCommandPayload,
} from "../editing/batch-insert.js";
import { TableExtension } from "../extension.js";

describe("Table batch insertion", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() =>
    cleanups
      .splice(0)
      .reverse()
      .forEach((cleanup) => cleanup()),
  );

  function fixture() {
    const editor = createTestEditor(TableExtension);
    cleanups.push(() => editor.dispose());
    cleanups.push(registerTableBatchInsertCommands(editor));
    let tableKey = "";
    const cellKeys: string[] = [];
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(2, 2, false);
        tableKey = table.getKey();
        for (const row of table.getChildren()) {
          if (!$isTableRowNode(row)) throw new Error("Expected row");
          for (const cell of row.getChildren()) {
            if (!$isTableCellNode(cell)) throw new Error("Expected cell");
            cellKeys.push(cell.getKey());
            cell
              .clear()
              .append(
                $createParagraphNode().append($createTextNode("original:")),
              );
          }
        }
        $getRoot().clear().append(table);
        table.getFirstDescendant()?.selectStart();
      },
      { discrete: true },
    );
    const payload: BatchInsertTableCellsCommandPayload = {
      tableKey,
      cellKeys,
      naming: { baseName: "Item", separator: "_", start: 1 },
      order: "row-major",
    };
    return {
      editor,
      payload,
      dispatch(overrides: Partial<BatchInsertTableCellsCommandPayload> = {}) {
        let result = false;
        editor.update(
          () => {
            result = editor.dispatchCommand(BATCH_INSERT_TABLE_CELLS_COMMAND, {
              ...payload,
              ...overrides,
            });
          },
          { discrete: true },
        );
        return result;
      },
      texts: () =>
        editor
          .getEditorState()
          .read(() =>
            cellKeys.map((key) => $getNodeByKey(key)?.getTextContent()),
          ),
    };
  }

  it("appends row-major or column-major sequences without replacing cell content", () => {
    const f = fixture();
    expect(
      f.editor
        .getEditorState()
        .read(() => $getTableBatchInsertState(f.payload)),
    ).toMatchObject({ rows: 2, columns: 2 });
    expect(f.dispatch()).toBe(true);
    expect(f.texts()).toEqual([
      "original:Item_1",
      "original:Item_2",
      "original:Item_3",
      "original:Item_4",
    ]);
    const column = fixture();
    expect(column.dispatch({ order: "column-major" })).toBe(true);
    expect(column.texts()).toEqual([
      "original:Item_1",
      "original:Item_3",
      "original:Item_2",
      "original:Item_4",
    ]);
  });

  it("rejects stale, duplicate, single and non-rectangular targets before mutation", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    for (const cellKeys of [
      [],
      [f.payload.cellKeys[0]!],
      ["missing", f.payload.cellKeys[0]!],
      [f.payload.cellKeys[0]!, f.payload.cellKeys[0]!],
      [f.payload.cellKeys[0]!, f.payload.cellKeys[3]!],
    ]) {
      expect(f.dispatch({ cellKeys })).toBe(false);
      expect(f.editor.getEditorState().toJSON()).toEqual(before);
    }
    expect(f.dispatch({ tableKey: "missing" })).toBe(false);
    expect(f.dispatch({ order: "invalid" as "row-major" })).toBe(false);
    expect(
      f.dispatch({
        naming: { ...f.payload.naming, start: Number.MAX_SAFE_INTEGER },
      }),
    ).toBe(false);
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });

  it("honors readonly and composition at the mutation boundary", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    f.editor.setEditable(false);
    expect(f.dispatch()).toBe(false);
    f.editor.setEditable(true);
    f.editor.update(
      () => {
        $setCompositionKey(
          getCell(f.payload.cellKeys[0]!).getFirstDescendant()!.getKey(),
        );
        expect(
          f.editor.dispatchCommand(BATCH_INSERT_TABLE_CELLS_COMMAND, f.payload),
        ).toBe(false);
        $setCompositionKey(null);
      },
      { discrete: true },
    );
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });

  it("prepares every host node before appending and rejects reused or attached nodes", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    f.editor.update(
      () => {
        const shared = $createTextNode("new");
        expect($appendTableCellBatch(f.editor, f.payload, () => shared)).toBe(
          false,
        );
        const attached = getCell(f.payload.cellKeys[0]!).getFirstDescendant()!;
        expect(
          $appendTableCellBatch(f.editor, f.payload, ({ index }) =>
            index === 0 ? $createTextNode("new") : attached,
          ),
        ).toBe(false);
      },
      { discrete: true },
    );
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    f.editor.update(
      () => {
        expect(
          $appendTableCellBatch(f.editor, f.payload, ({ name }) =>
            $createParagraphNode().append($createTextNode(name)),
          ),
        ).toBe(true);
      },
      { discrete: true },
    );
    expect(f.texts()).toEqual([
      "original:\n\nItem_1",
      "original:\n\nItem_2",
      "original:\n\nItem_3",
      "original:\n\nItem_4",
    ]);
  });

  it("propagates failed factory creation before appending any cell", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    f.editor.update(
      () => {
        expect(() =>
          $appendTableCellBatch(f.editor, f.payload, ({ index }) => {
            if (index === 2) throw new Error("template failure");
            return $createTextNode("new");
          }),
        ).toThrow("template failure");
      },
      { discrete: true },
    );
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });

  it("validates merged-cell rectangles and rejects nested-table foreign keys", () => {
    const f = fixture();
    let nestedCellKey = "";
    f.editor.update(
      () => {
        const first = $getNodeByKey(f.payload.cellKeys[0]!);
        const second = $getNodeByKey(f.payload.cellKeys[1]!);
        if (!$isTableCellNode(first) || !$isTableCellNode(second))
          throw new Error("Expected cells");
        first.setColSpan(2);
        second.remove();
        const nested = $createTableNodeWithDimensions(1, 1, false);
        const nestedRow = nested.getFirstChildOrThrow();
        if (!$isTableRowNode(nestedRow)) throw new Error("Expected nested row");
        nestedCellKey = nestedRow.getFirstChildOrThrow().getKey();
        first.append(nested);
      },
      { discrete: true },
    );
    expect(
      f.dispatch({ cellKeys: [f.payload.cellKeys[0]!, nestedCellKey] }),
    ).toBe(false);
    expect(
      f.dispatch({
        cellKeys: [f.payload.cellKeys[0]!, f.payload.cellKeys[2]!],
      }),
    ).toBe(false);
    expect(
      f.dispatch({
        cellKeys: [
          f.payload.cellKeys[0]!,
          f.payload.cellKeys[2]!,
          f.payload.cellKeys[3]!,
        ],
      }),
    ).toBe(true);
  });

  function getCell(key: string) {
    const cell = $getNodeByKey(key);
    if (!$isTableCellNode(cell)) throw new Error("Expected cell");
    return cell;
  }

  it("rejects a captured target after its row order changes", () => {
    const f = fixture();
    const state = f.editor
      .getEditorState()
      .read(() => $getTableBatchInsertState(f.payload))!;
    f.editor.update(
      () => {
        const table = $getNodeByKey(f.payload.tableKey);
        if (!$isTableNode(table)) throw new Error("Expected table");
        table.append(table.getFirstChildOrThrow());
      },
      { discrete: true },
    );
    const before = f.editor.getEditorState().toJSON();
    expect(f.dispatch({ expectedCells: state.cells })).toBe(false);
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    expect(f.dispatch()).toBe(true);
  });

  it("records the entire batch as one undo/redo step", () => {
    const f = fixture();
    f.editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    f.editor.update(
      () => {
        const selection = $getSelection();
        if (selection !== null) $setSelection(selection.clone());
      },
      { discrete: true, tag: HISTORY_PUSH_TAG },
    );
    const before = f.editor.getEditorState().toJSON();
    expect(f.dispatch()).toBe(true);
    const after = f.editor.getEditorState().toJSON();
    expect(f.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    f.editor.read(() => undefined);
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    expect(f.editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    f.editor.read(() => undefined);
    expect(f.editor.getEditorState().toJSON()).toEqual(after);
  });

  it("checks naming collisions and numeric overflow without allocating invalid plans", () => {
    const naming = { baseName: " Field ", separator: "_", start: 1 };
    expect(createTableBatchInsertNamePlan(2, naming).names).toEqual([
      "Field_1",
      "Field_2",
    ]);
    expect(
      createTableBatchInsertNamePlan(2, naming, new Set(["Field_2"])).names,
    ).toEqual([]);
    expect(
      createTableBatchInsertNamePlan(2, {
        ...naming,
        start: Number.MAX_SAFE_INTEGER,
      }).names,
    ).toEqual([]);
    expect(
      createTableBatchInsertNamePlan(2, { ...naming, start: -1 }).names,
    ).toEqual([]);
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    f.editor.update(
      () => {
        expect(
          $appendTableCellBatch(
            f.editor,
            f.payload,
            ({ name }) => $createTextNode(name),
            new Set(["Item_2"]),
          ),
        ).toBe(false);
      },
      { discrete: true },
    );
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });
});
