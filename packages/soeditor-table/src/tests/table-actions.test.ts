// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $createTableSelectionFrom,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  $isTableSelection,
} from "@lexical/table";
import { createTestEditor } from "@soeditor/testing";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
  $setCompositionKey,
  $setSelection,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  UNDO_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { NestedTablePluginExtension } from "../document/nested-table-extension.js";
import { $setTableRowProperties } from "../document/row-properties.js";
import { createTableClipboardSnapshot } from "../clipboard/selection-export.js";
import { encodeTableClipboardHtml } from "../clipboard/html-codec.js";
import { resolveCurrentTableSelection } from "../editing/selection.js";
import {
  CLEAR_TABLE_CELL_CONTENTS_COMMAND,
  DELETE_TABLE_COMMAND,
  INSERT_TABLE_PARAGRAPH_COMMAND,
  registerTableActionCommands,
} from "../editing/table-actions.js";

function dispatch<T>(
  editor: LexicalEditor,
  command: LexicalCommand<T>,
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

describe("Table content and block actions", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() =>
    cleanups
      .splice(0)
      .reverse()
      .forEach((cleanup) => cleanup()),
  );

  function fixture() {
    const editor = createTestEditor(NestedTablePluginExtension);
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerTableActionCommands(
        editor,
        { showHiddenRows: () => false },
        { isStructureEditingEnabled: () => true },
      ),
    );
    const cells: string[] = [];
    let tableKey = "";
    let textKey = "";
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(2, 2, false);
        tableKey = table.getKey();
        for (const row of table.getChildren()) {
          if (!$isTableRowNode(row)) throw new Error("Expected row");
          for (const cell of row.getChildren()) {
            if (!$isTableCellNode(cell)) throw new Error("Expected cell");
            cells.push(cell.getKey());
            const text = $createTextNode(`cell ${cells.length}`);
            textKey = text.getKey();
            cell.clear().append($createParagraphNode().append(text));
          }
        }
        $getRoot().clear().append(table);
        table.getFirstDescendant()?.selectStart();
      },
      { discrete: true, tag: HISTORY_PUSH_TAG },
    );
    function select(first = 0, last = first) {
      editor.update(
        () => {
          const table = $getNodeByKey(tableKey);
          const anchor = $getNodeByKey(cells[first]!);
          const focus = $getNodeByKey(cells[last]!);
          if (
            !$isTableNode(table) ||
            !$isTableCellNode(anchor) ||
            !$isTableCellNode(focus)
          )
            throw new Error("Expected table selection targets");
          if (first === last) anchor.selectStart();
          else $setSelection($createTableSelectionFrom(table, anchor, focus));
        },
        { discrete: true },
      );
    }
    return { editor, tableKey, cells, textKey, select };
  }

  it("preserves outer cells containing hidden nested rows when clearing in consumption mode", () => {
    const f = fixture();
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        const nested = $createTableNodeWithDimensions(1, 1, false);
        const row = nested.getFirstChildOrThrow();
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        $setTableRowProperties(row, { name: "", visible: false });
        const nestedCell = row.getFirstChildOrThrow();
        if (!$isTableCellNode(nestedCell))
          throw new Error("Expected nested cell");
        nestedCell
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("concealed nested")),
          );
        cell.append(nested);
      },
      { discrete: true },
    );
    f.select(0, 1);
    f.editor.getEditorState().read(() => {
      const context = resolveCurrentTableSelection();
      if (context === null) throw new Error("Expected selected cells");
      const html = encodeTableClipboardHtml(
        createTableClipboardSnapshot(context),
      );
      expect(html).toContain("cell 1");
      expect(html).not.toContain("concealed nested");
    });
    expect(JSON.stringify(f.editor.getEditorState().toJSON())).toContain(
      "concealed nested",
    );
    expect(
      dispatch(f.editor, CLEAR_TABLE_CELL_CONTENTS_COMMAND, {
        tableKey: f.tableKey,
      }),
    ).toBe(true);
    f.editor.getEditorState().read(() => {
      expect($getNodeByKey(f.cells[0]!)?.getTextContent()).toContain(
        "concealed nested",
      );
      expect($getNodeByKey(f.cells[0]!)?.getTextContent()).toContain("cell 1");
      expect($getNodeByKey(f.cells[1]!)?.getTextContent()).toBe("");
    });
  });

  it("clears only selected cells while preserving paragraphs, formatting and table selection", () => {
    const f = fixture();
    let preservedParagraph = "";
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        const paragraph = cell.getFirstChildOrThrow();
        if (!$isParagraphNode(paragraph)) throw new Error("Expected paragraph");
        paragraph.setFormat("center");
        preservedParagraph = paragraph.getKey();
        cell.append($createParagraphNode().append($createTextNode("second")));
        cell.append($createTableNodeWithDimensions(1, 1, false));
      },
      { discrete: true },
    );
    f.select(0, 1);
    const before = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, CLEAR_TABLE_CELL_CONTENTS_COMMAND, {
        tableKey: f.tableKey,
      }),
    ).toBe(true);
    f.editor.getEditorState().read(() => {
      const first = $getNodeByKey(f.cells[0]!);
      const second = $getNodeByKey(f.cells[1]!);
      const unselected = $getNodeByKey(f.cells[2]!);
      if (!$isTableCellNode(first)) throw new Error("Expected cell");
      expect(first.getChildrenSize()).toBe(2);
      expect(first.getChildren().every($isParagraphNode)).toBe(true);
      expect(first.getFirstChildOrThrow().getKey()).toBe(preservedParagraph);
      expect(
        (
          $getNodeByKey(preservedParagraph) as ReturnType<
            typeof $createParagraphNode
          >
        ).getFormatType(),
      ).toBe("center");
      expect(first.getTextContent()).toBe("\n\n");
      expect(second?.getTextContent()).toBe("");
      expect(unselected?.getTextContent()).toBe("cell 3");
      expect($isTableSelection($getSelection())).toBe(true);
    });
    const after = f.editor.getEditorState().toJSON();
    expect(f.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    f.editor.update(() => {}, { discrete: true });
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    expect(f.editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    f.editor.update(() => {}, { discrete: true });
    expect(f.editor.getEditorState().toJSON()).toEqual(after);
  });

  it("repairs cells containing only nested blocks when clearing a multi-cell selection", () => {
    const f = fixture();
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cell.clear().append($createTableNodeWithDimensions(1, 1, false));
      },
      { discrete: true },
    );
    f.select(0, 1);
    expect(
      dispatch(f.editor, CLEAR_TABLE_CELL_CONTENTS_COMMAND, {
        tableKey: f.tableKey,
      }),
    ).toBe(true);
    f.editor.getEditorState().read(() => {
      const cell = $getNodeByKey(f.cells[0]!);
      if (!$isTableCellNode(cell)) throw new Error("Expected cell");
      expect(cell.getChildrenSize()).toBe(1);
      expect($isParagraphNode(cell.getFirstChild())).toBe(true);
    });
  });

  it("requires multiple selected cells for clearing", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, CLEAR_TABLE_CELL_CONTENTS_COMMAND, {
        tableKey: f.tableKey,
      }),
    ).toBe(false);
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });

  it.each(["before", "after"] as const)(
    "inserts a paragraph %s the live table and selects it",
    (side) => {
      const f = fixture();
      const before = f.editor.getEditorState().toJSON();
      expect(
        dispatch(f.editor, INSERT_TABLE_PARAGRAPH_COMMAND, {
          tableKey: f.tableKey,
          side,
        }),
      ).toBe(true);
      f.editor.getEditorState().read(() => {
        const children = $getRoot().getChildren();
        const paragraph = children[side === "before" ? 0 : 1];
        expect(children).toHaveLength(2);
        expect($isParagraphNode(paragraph)).toBe(true);
        const selection = $getSelection();
        expect($isRangeSelection(selection) && selection.anchor.key).toBe(
          paragraph?.getKey(),
        );
      });
      expect(f.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
      f.editor.update(() => {}, { discrete: true });
      expect(f.editor.getEditorState().toJSON()).toEqual(before);
    },
  );

  it("deletes the whole table and leaves an editable paragraph with undo", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, DELETE_TABLE_COMMAND, { tableKey: f.tableKey }),
    ).toBe(true);
    f.editor.getEditorState().read(() => {
      expect($getNodeByKey(f.tableKey)).toBeNull();
      expect($getRoot().getChildrenSize()).toBe(1);
      expect($isParagraphNode($getRoot().getFirstChild())).toBe(true);
      expect($isRangeSelection($getSelection())).toBe(true);
    });
    expect(f.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    f.editor.update(() => {}, { discrete: true });
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });

  it("deletes only the selected nested table and repairs its empty owning cell", () => {
    const f = fixture();
    let innerKey = "";
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        const inner = $createTableNodeWithDimensions(1, 1, false);
        innerKey = inner.getKey();
        cell.clear().append(inner);
        inner.getFirstDescendant()?.selectStart();
      },
      { discrete: true },
    );
    expect(
      dispatch(f.editor, DELETE_TABLE_COMMAND, { tableKey: f.tableKey }),
    ).toBe(false);
    expect(
      dispatch(f.editor, DELETE_TABLE_COMMAND, { tableKey: innerKey }),
    ).toBe(true);
    f.editor.getEditorState().read(() => {
      expect($isTableNode($getNodeByKey(f.tableKey))).toBe(true);
      const cell = $getNodeByKey(f.cells[0]!);
      if (!$isTableCellNode(cell)) throw new Error("Expected owning cell");
      expect(cell.isAttached()).toBe(true);
      expect(cell.getChildrenSize()).toBe(1);
      expect($isParagraphNode(cell.getFirstChild())).toBe(true);
    });
  });

  it("rejects malformed, stale and noneditable targets without changing content", () => {
    const f = fixture();
    f.select(0, 1);
    const before = f.editor.getEditorState().toJSON();
    const commands = [
      CLEAR_TABLE_CELL_CONTENTS_COMMAND,
      DELETE_TABLE_COMMAND,
      INSERT_TABLE_PARAGRAPH_COMMAND,
    ];
    for (const command of commands) {
      for (const payload of [
        null,
        { tableKey: "missing", side: "before" },
        { tableKey: 12, side: "before" },
      ]) {
        expect(
          dispatch(f.editor, command as LexicalCommand<unknown>, payload),
        ).toBe(false);
      }
      const payload = { tableKey: f.tableKey, side: "before" };
      f.editor.setEditable(false);
      expect(
        dispatch(f.editor, command as LexicalCommand<unknown>, payload),
      ).toBe(false);
      f.editor.setEditable(true);
      f.editor.update(
        () => {
          $setCompositionKey(f.textKey);
        },
        { discrete: true },
      );
      expect(
        dispatch(f.editor, command as LexicalCommand<unknown>, payload),
      ).toBe(false);
      f.editor.update(
        () => {
          $setCompositionKey(null);
        },
        { discrete: true },
      );
    }
    expect(
      dispatch(f.editor, INSERT_TABLE_PARAGRAPH_COMMAND, {
        tableKey: f.tableKey,
        side: "invalid" as "before",
      }),
    ).toBe(false);
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });
});
