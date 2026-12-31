// @vitest-environment happy-dom
import { signal, type ReadonlySignal } from "@lexical/extension";
import {
  MOVE_TABLE_COLUMN_COMMAND,
  MOVE_TABLE_ROW_COMMAND,
} from "../editing/commands.js";
import {
  $createTableNodeWithDimensions,
  $createTableSelectionFrom,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  configExtension,
  KEY_TAB_COMMAND,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import {
  APPEND_TABLE_COLUMN_COMMAND,
  APPEND_TABLE_ROW_COMMAND,
  DELETE_TABLE_COLUMN_COMMAND,
  DELETE_TABLE_ROW_COMMAND,
  DELETE_TABLE_COMMAND,
  INSERT_TABLE_COLUMN_COMMAND,
  INSERT_TABLE_ROW_COMMAND,
  MERGE_TABLE_CELLS_COMMAND,
  SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND,
  TableEditingPluginExtension,
  UNMERGE_TABLE_CELL_COMMAND,
} from "../plugins/editing/index.js";
import { TABLE_CONTROLS_ACTION_COMMAND } from "../interaction/controls/commands.js";
import { TableControlsPluginExtension } from "../plugins/controls/index.js";

const editors: ReturnType<typeof createTestEditor>[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.dispose()));

function fixture(structureEditing: ReadonlySignal<boolean>) {
  const editor = createTestEditor(
    configExtension(TableEditingPluginExtension, { structureEditing }),
    TableControlsPluginExtension,
  );
  editors.push(editor);
  let tableKey = "";
  let outsideKey = "";
  const cells: string[] = [];
  const update = (callback: () => void) =>
    editor.update(callback, { discrete: true });
  update(() => {
    const table = $createTableNodeWithDimensions(2, 2, false);
    tableKey = table.getKey();
    for (const row of table.getChildren()) {
      if (!$isTableRowNode(row)) throw new Error("Expected row");
      for (const cell of row.getChildren()) {
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cells.push(cell.getKey());
        cell
          .clear()
          .append($createParagraphNode().append($createTextNode("value")));
      }
    }
    const outside = $createParagraphNode().append($createTextNode("after"));
    outsideKey = outside.getKey();
    $getRoot().clear().append(table, outside);
    table.getFirstDescendant()!.selectStart();
  });
  const select = (index: number) =>
    update(() => $getNodeByKey(cells[index]!)!.selectStart());
  const rows = () =>
    editor.read(() => {
      const table = $getNodeByKey(tableKey);
      if (!$isTableNode(table)) throw new Error("Expected table");
      return table.getChildrenSize();
    });
  return { editor, tableKey, cells, outsideKey, update, select, rows };
}

describe("Table structure editing permission", () => {
  it("rejects direct structure and Controls commands, preserves content formatting, and restores permission without rebuilding the editor", () => {
    const enabled = signal(false);
    const f = fixture(enabled);
    f.update(() => {
      const table = $getNodeByKey(f.tableKey);
      const first = $getNodeByKey(f.cells[0]!);
      const second = $getNodeByKey(f.cells[1]!);
      if (
        !$isTableNode(table) ||
        !$isTableCellNode(first) ||
        !$isTableCellNode(second)
      )
        throw new Error("Expected cells");
      $setSelection($createTableSelectionFrom(table, first, second));
    });
    const before = f.editor.getEditorState().toJSON();
    const target = { tableKey: f.tableKey };
    for (const dispatch of [
      () =>
        f.editor.dispatchCommand(INSERT_TABLE_ROW_COMMAND, {
          ...target,
          side: "after",
        }),
      () =>
        f.editor.dispatchCommand(INSERT_TABLE_COLUMN_COMMAND, {
          ...target,
          side: "after",
        }),
      () => f.editor.dispatchCommand(APPEND_TABLE_ROW_COMMAND, target),
      () => f.editor.dispatchCommand(APPEND_TABLE_COLUMN_COMMAND, target),
      () => f.editor.dispatchCommand(DELETE_TABLE_ROW_COMMAND, target),
      () => f.editor.dispatchCommand(DELETE_TABLE_COLUMN_COMMAND, target),
      () => f.editor.dispatchCommand(DELETE_TABLE_COMMAND, target),
      () => f.editor.dispatchCommand(MERGE_TABLE_CELLS_COMMAND, target),
      () => f.editor.dispatchCommand(UNMERGE_TABLE_CELL_COMMAND, target),
      () =>
        f.editor.dispatchCommand(MOVE_TABLE_ROW_COMMAND, {
          ...target,
          fromIndex: 0,
          toIndex: 1,
        }),
      () =>
        f.editor.dispatchCommand(MOVE_TABLE_COLUMN_COMMAND, {
          ...target,
          fromIndex: 0,
          toIndex: 1,
        }),
      () =>
        f.editor.dispatchCommand(TABLE_CONTROLS_ACTION_COMMAND, {
          kind: "append",
          gridKey: f.tableKey,
          axis: "row",
        }),
    ]) {
      expect(dispatch()).toBe(false);
    }
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    expect(
      f.editor.dispatchCommand(SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND, {
        ...target,
        alignment: "middle",
      }),
    ).toBe(true);
    enabled.value = true;
    f.select(0);
    expect(
      f.editor.dispatchCommand(INSERT_TABLE_ROW_COMMAND, {
        ...target,
        side: "after",
      }),
    ).toBe(true);
    // Flush the normal Lexical commit before reading the new state.
    f.update(() => {});
    expect(f.rows()).toBe(3);
    enabled.value = false;
    expect(f.editor.dispatchCommand(APPEND_TABLE_ROW_COMMAND, target)).toBe(
      false,
    );
    expect(f.rows()).toBe(3);
  });

  it("keeps Tab navigation but exits the last cell without inserting a row when permission is revoked", () => {
    const enabled = signal(true);
    const f = fixture(enabled);
    enabled.value = false;
    f.select(0);
    expect(
      f.editor.dispatchCommand(
        KEY_TAB_COMMAND,
        new KeyboardEvent("keydown", { key: "Tab" }),
      ),
    ).toBe(true);
    f.update(() => {});
    expect(
      f.editor.read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection)
          ? selection.anchor
              .getNode()
              .getParents()
              .some((node) => node.getKey() === f.cells[1])
          : false;
      }),
    ).toBe(true);
    f.select(3);
    expect(
      f.editor.dispatchCommand(
        KEY_TAB_COMMAND,
        new KeyboardEvent("keydown", { key: "Tab" }),
      ),
    ).toBe(true);
    f.update(() => {});
    expect(f.rows()).toBe(2);
    expect(
      f.editor.read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection)
          ? selection.anchor
              .getNode()
              .getParents()
              .some((node) => node.getKey() === f.outsideKey) ||
              selection.anchor.key === f.outsideKey
          : false;
      }),
    ).toBe(true);
    enabled.value = true;
    f.select(3);
    expect(
      f.editor.dispatchCommand(
        KEY_TAB_COMMAND,
        new KeyboardEvent("keydown", { key: "Tab" }),
      ),
    ).toBe(true);
    f.update(() => {});
    expect(f.rows()).toBe(3);
  });

  it("preserves a merged cell after revocation and permits splitting it after restoration", () => {
    const enabled = signal(true);
    const f = fixture(enabled);
    f.update(() => {
      const table = $getNodeByKey(f.tableKey);
      const first = $getNodeByKey(f.cells[0]!);
      const second = $getNodeByKey(f.cells[1]!);
      if (
        !$isTableNode(table) ||
        !$isTableCellNode(first) ||
        !$isTableCellNode(second)
      )
        throw new Error("Expected cells");
      $setSelection($createTableSelectionFrom(table, first, second));
    });
    expect(
      f.editor.dispatchCommand(MERGE_TABLE_CELLS_COMMAND, {
        tableKey: f.tableKey,
      }),
    ).toBe(true);
    f.update(() => {});
    const merged = f.editor.getEditorState().toJSON();
    enabled.value = false;
    expect(
      f.editor.dispatchCommand(UNMERGE_TABLE_CELL_COMMAND, {
        tableKey: f.tableKey,
      }),
    ).toBe(false);
    expect(f.editor.getEditorState().toJSON()).toEqual(merged);
    enabled.value = true;
    expect(
      f.editor.dispatchCommand(UNMERGE_TABLE_CELL_COMMAND, {
        tableKey: f.tableKey,
      }),
    ).toBe(true);
  });
});
