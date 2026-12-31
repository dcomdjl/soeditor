// @vitest-environment happy-dom
import { signal } from "@lexical/extension";
import {
  $createTableNodeWithDimensions,
  $createTableSelectionFrom,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import {
  $createNodeSelection,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  configExtension,
  defineExtension,
  KEY_ARROW_UP_COMMAND,
  KEY_TAB_COMMAND,
  SELECTION_CHANGE_COMMAND,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import { NestedTablePluginExtension } from "../plugins/nested/index.js";
import { TableExtension } from "../extension.js";
import { $setTableRowProperties } from "../document/row-properties.js";
import { findNearestTableCell } from "../document/table-target.js";
import {
  $getTableEditingState,
  MERGE_TABLE_CELLS_COMMAND,
  INSERT_TABLE_ROW_COMMAND,
  TableEditingPluginExtension,
} from "../plugins/editing/index.js";

const editors: ReturnType<typeof createTestEditor>[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.dispose()));

function fixture(editing = true) {
  const shown = signal(false);
  const editor = createTestEditor(
    defineExtension({
      name: "@soeditor/table/tests/RowNavigation",
      dependencies: [
        configExtension(TableExtension, { showHiddenRows: shown }),
        NestedTablePluginExtension,
        ...(editing ? [TableEditingPluginExtension] : []),
      ],
    }),
  );
  editors.push(editor);
  let tableKey = "";
  let outsideKey = "";
  const rowKeys: string[] = [];
  const cellKeys: string[][] = [];
  const update = (callback: () => void) =>
    editor.update(callback, { discrete: true });
  update(() => {
    const table = $createTableNodeWithDimensions(3, 2, false);
    tableKey = table.getKey();
    for (const [index, row] of table.getChildren().entries()) {
      if (!$isTableRowNode(row)) throw new Error("Expected row");
      rowKeys.push(row.getKey());
      cellKeys.push(
        row.getChildren().map((cell, column) => {
          if (!$isTableCellNode(cell)) throw new Error("Expected cell");
          cell
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode(`${index}:${column}`),
              ),
            );
          return cell.getKey();
        }),
      );
    }
    const outside = $createParagraphNode().append($createTextNode("outside"));
    outsideKey = outside.getKey();
    $getRoot().clear().append(table, outside);
    outside.selectEnd();
  });
  const hide = (...indices: number[]) =>
    update(() => {
      for (const index of indices) {
        const row = $getNodeByKey(rowKeys[index]!);
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        $setTableRowProperties(row, { name: "", visible: false });
      }
    });
  const select = (row: number, column: number) =>
    update(() => {
      $getNodeByKey(cellKeys[row]![column]!)!.selectStart();
    });
  const selectedCell = () =>
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      return $isRangeSelection(selection)
        ? (findNearestTableCell(selection.anchor.getNode())?.getKey() ?? null)
        : null;
    });
  const show = (value: boolean) => {
    shown.value = value;
    update(() => $getNodeByKey(tableKey)!.markDirty());
  };
  return {
    editor,
    update,
    hide,
    select,
    selectedCell,
    show,
    tableKey,
    outsideKey,
    rowKeys,
    cellKeys,
  };
}

describe("Table hidden row selection and navigation", () => {
  it("moves the selection to the next visible row in the same column without Editing installed", () => {
    const f = fixture(false);
    f.select(1, 1);
    f.hide(1);
    expect(f.selectedCell()).toBe(f.cellKeys[2]![1]);
    expect(
      f.editor
        .getEditorState()
        .read(() => $getNodeByKey(f.cellKeys[1]![1]!)!.getTextContent()),
    ).toBe("1:1");
  });

  it("uses backward direction when selection enters a hidden row", () => {
    const f = fixture();
    f.hide(1);
    f.select(2, 1);
    f.editor.setRootElement(document.createElement("div"));
    f.update(() => {
      f.editor.dispatchCommand(
        KEY_ARROW_UP_COMMAND,
        new KeyboardEvent("keydown", { key: "ArrowUp" }),
      );
      $getNodeByKey(f.cellKeys[1]![1]!)!.selectStart();
      f.editor.dispatchCommand(SELECTION_CHANGE_COMMAND, undefined);
    });
    expect(f.selectedCell()).toBe(f.cellKeys[0]![1]);
  });

  it("repairs object selections and mode changes using the canonical selection", () => {
    const f = fixture(false);
    f.show(true);
    f.hide(1);
    f.update(() => {
      const selection = $createNodeSelection();
      selection.add(f.cellKeys[1]![0]!);
      $setSelection(selection);
    });
    f.show(false);
    expect(f.selectedCell()).toBe(f.cellKeys[2]![0]);
  });

  it("leaves a fully hidden table and keeps its content", () => {
    const f = fixture(false);
    f.select(1, 0);
    f.hide(0, 1, 2);
    expect(f.selectedCell()).toBeNull();
    f.editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection))
        expect(
          selection.anchor.getNode().getTopLevelElementOrThrow().getKey(),
        ).toBe(f.outsideKey);
      const table = $getNodeByKey(f.tableKey);
      if (!$isTableNode(table)) throw new Error("Expected table");
      expect(table.getChildrenSize()).toBe(3);
    });
  });

  it("tabs over hidden rows in both directions and appends beyond a hidden tail", () => {
    const f = fixture();
    f.hide(1);
    f.select(0, 1);
    const tab = (shiftKey = false) =>
      f.update(() => {
        const event = new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey,
          cancelable: true,
        });
        expect(f.editor.dispatchCommand(KEY_TAB_COMMAND, event)).toBe(true);
        expect(event.defaultPrevented).toBe(true);
      });
    tab();
    expect(f.selectedCell()).toBe(f.cellKeys[2]![0]);
    tab(true);
    expect(f.selectedCell()).toBe(f.cellKeys[0]![1]);
    f.hide(2);
    tab();
    f.editor.getEditorState().read(() => {
      const table = $getNodeByKey(f.tableKey);
      if (!$isTableNode(table)) throw new Error("Expected table");
      const row = table.getLastChild();
      if (!$isTableRowNode(row)) throw new Error("Expected row");
      expect(table.getChildrenSize()).toBe(4);
      expect(f.selectedCell()).toBe(row.getFirstChild()?.getKey());
    });
  });

  it("rejects mixed visibility merges even when design mode shows all rows", () => {
    const f = fixture();
    f.show(true);
    f.hide(1);
    f.update(() => {
      const table = $getNodeByKey(f.tableKey);
      const anchor = $getNodeByKey(f.cellKeys[0]![0]!);
      const focus = $getNodeByKey(f.cellKeys[1]![0]!);
      if (
        !$isTableNode(table) ||
        !$isTableCellNode(anchor) ||
        !$isTableCellNode(focus)
      )
        throw new Error("Expected table");
      $setSelection($createTableSelectionFrom(table, anchor, focus));
      expect($getTableEditingState()?.canMerge).toBe(false);
      expect(
        f.editor.dispatchCommand(MERGE_TABLE_CELLS_COMMAND, {
          tableKey: f.tableKey,
        }),
      ).toBe(false);
      expect(anchor.getRowSpan()).toBe(1);
    });
  });
  it("moves nested-table selection outside the outer hidden row", () => {
    const f = fixture(false);
    f.update(() => {
      const outer = $getNodeByKey(f.cellKeys[1]![1]!);
      if (!$isTableCellNode(outer)) throw new Error("Expected cell");
      const nested = $createTableNodeWithDimensions(1, 1, false);
      outer.append(nested);
      nested.getFirstDescendant()!.selectStart();
    });
    f.hide(1);
    expect(f.selectedCell()).toBe(f.cellKeys[2]![1]);
  });

  it("rejects insertion through a hidden merged span before mutating the document", () => {
    const f = fixture();
    f.show(true);
    f.hide(0, 1);
    f.update(() => {
      const table = $getNodeByKey(f.tableKey);
      const anchor = $getNodeByKey(f.cellKeys[0]![0]!);
      const focus = $getNodeByKey(f.cellKeys[1]![0]!);
      if (
        !$isTableNode(table) ||
        !$isTableCellNode(anchor) ||
        !$isTableCellNode(focus)
      )
        throw new Error("Expected table");
      $setSelection($createTableSelectionFrom(table, anchor, focus));
      expect(
        f.editor.dispatchCommand(MERGE_TABLE_CELLS_COMMAND, {
          tableKey: f.tableKey,
        }),
      ).toBe(true);
    });
    f.select(0, 1);
    const before = JSON.stringify(f.editor.getEditorState().toJSON());
    f.update(() => {
      expect(
        f.editor.dispatchCommand(INSERT_TABLE_ROW_COMMAND, {
          tableKey: f.tableKey,
          side: "after",
        }),
      ).toBe(false);
    });
    expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(before);
  });
  it.each([false, true])(
    "skips a hidden nested table at the target cell edge (backwards=%s)",
    (backwards) => {
      const f = fixture(false);
      const targetRow = backwards ? 0 : 2;
      let paragraphKey = "";
      f.update(() => {
        const cell = $getNodeByKey(f.cellKeys[targetRow]![1]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        const nested = $createTableNodeWithDimensions(1, 1, false);
        const row = nested.getFirstChild();
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        $setTableRowProperties(row, { name: "", visible: false });
        const paragraph = $createParagraphNode().append(
          $createTextNode("visible destination"),
        );
        paragraphKey = paragraph.getKey();
        cell
          .clear()
          .append(...(backwards ? [paragraph, nested] : [nested, paragraph]));
      });
      f.select(1, 1);
      if (backwards)
        f.update(() => {
          f.editor.dispatchCommand(
            KEY_ARROW_UP_COMMAND,
            new KeyboardEvent("keydown", { key: "ArrowUp" }),
          );
        });
      f.hide(1);
      f.editor.read(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("Expected range");
        expect(selection.anchor.getNode().getParent()?.getKey()).toBe(
          paragraphKey,
        );
      });
    },
  );

  it("leaves consecutive fully hidden tables without entering the next table", () => {
    const f = fixture(false);
    f.update(() => {
      const table = $getNodeByKey(f.tableKey);
      if (!$isTableNode(table)) throw new Error("Expected table");
      const next = $createTableNodeWithDimensions(2, 1, false);
      table.insertAfter(next);
      for (const row of next.getChildren()) {
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        $setTableRowProperties(row, { name: "", visible: false });
      }
    });
    f.select(1, 1);
    f.hide(0, 1, 2);
    f.editor.read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) throw new Error("Expected range");
      expect(
        selection.anchor.getNode().getTopLevelElementOrThrow().getKey(),
      ).toBe(f.outsideKey);
    });
  });
  it("uses the visible cell boundary when all its nested content is hidden", () => {
    const f = fixture(false);
    const cellKey = f.cellKeys[2]![1]!;
    f.update(() => {
      const cell = $getNodeByKey(cellKey);
      if (!$isTableCellNode(cell)) throw new Error("Expected cell");
      const nested = $createTableNodeWithDimensions(1, 1, false);
      const row = nested.getFirstChild();
      if (!$isTableRowNode(row)) throw new Error("Expected row");
      $setTableRowProperties(row, { name: "", visible: false });
      cell.clear().append(nested);
    });
    f.select(1, 1);
    f.hide(1);
    f.editor.read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) throw new Error("Expected range");
      expect(selection.anchor).toMatchObject({
        key: cellKey,
        offset: 0,
        type: "element",
      });
      expect(selection.isCollapsed()).toBe(true);
    });
  });

  it("moves backward past a preceding fully hidden table", () => {
    const f = fixture(false);
    let beforeKey = "";
    f.update(() => {
      const table = $getNodeByKey(f.tableKey);
      if (!$isTableNode(table)) throw new Error("Expected table");
      const before = $createParagraphNode().append(
        $createTextNode("before tables"),
      );
      beforeKey = before.getKey();
      const previous = $createTableNodeWithDimensions(1, 1, false);
      table.insertBefore(before);
      table.insertBefore(previous);
      const row = previous.getFirstChild();
      if (!$isTableRowNode(row)) throw new Error("Expected row");
      $setTableRowProperties(row, { name: "", visible: false });
      f.editor.dispatchCommand(
        KEY_ARROW_UP_COMMAND,
        new KeyboardEvent("keydown", { key: "ArrowUp" }),
      );
    });
    f.select(1, 1);
    f.hide(0, 1, 2);
    f.editor.read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) throw new Error("Expected range");
      expect(
        selection.anchor.getNode().getTopLevelElementOrThrow().getKey(),
      ).toBe(beforeKey);
    });
  });
});
