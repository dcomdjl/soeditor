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
  $setSelection,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import {
  $getTableEditingState,
  MERGE_TABLE_CELLS_COMMAND,
  SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND,
  UNMERGE_TABLE_CELL_COMMAND,
} from "../plugins/editing/index.js";
import { NestedTableFullTestExtension } from "./test-extensions.js";

describe("Table editing state and cell formatting", () => {
  const editors: ReturnType<typeof createTestEditor>[] = [];
  afterEach(() => editors.splice(0).forEach((editor) => editor.dispose()));
  function fixture() {
    const editor = createTestEditor(NestedTableFullTestExtension);
    editors.push(editor);
    let tableKey = "";
    const cells: string[] = [];
    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(2, 2, false);
        tableKey = table.getKey();
        for (const row of table.getChildren()) {
          if (!$isTableRowNode(row)) continue;
          for (const cell of row.getChildren()) {
            if (!$isTableCellNode(cell)) continue;
            cells.push(cell.getKey());
            cell
              .clear()
              .append(
                $createParagraphNode().append(
                  $createTextNode(String(cells.length)),
                ),
              );
          }
        }
        $getRoot()
          .clear()
          .append(
            table,
            $createParagraphNode().append($createTextNode("outside")),
          );
        $getRoot().getLastChildOrThrow().selectEnd();
      },
      { discrete: true },
    );
    const select = (start: number, end = start) =>
      editor.update(
        () => {
          const table = $getNodeByKey(tableKey);
          const anchor = $getNodeByKey(cells[start]!);
          const focus = $getNodeByKey(cells[end]!);
          if (
            !$isTableNode(table) ||
            !$isTableCellNode(anchor) ||
            !$isTableCellNode(focus)
          )
            throw new Error("missing cells");
          if (start === end) anchor.selectStart();
          else $setSelection($createTableSelectionFrom(table, anchor, focus));
        },
        { discrete: true },
      );
    return {
      editor,
      tableKey,
      cells,
      select,
      state: () => editor.getEditorState().read($getTableEditingState),
    };
  }
  it("reports exact merge/unmerge capabilities and span-aware dimensions", () => {
    const f = fixture();
    expect(f.state()).toBeNull();
    f.select(0);
    expect(f.state()).toMatchObject({
      rowCount: 2,
      columnCount: 2,
      selectedCellCount: 1,
      canMerge: false,
      canUnmerge: false,
      rowHeight: null,
    });
    f.select(0, 1);
    expect(f.state()).toMatchObject({
      selectedCellCount: 2,
      canMerge: true,
      canUnmerge: false,
    });
    f.editor.update(
      () => {
        expect(
          f.editor.dispatchCommand(MERGE_TABLE_CELLS_COMMAND, {
            tableKey: f.tableKey,
          }),
        ).toBe(true);
      },
      { discrete: true },
    );
    expect(f.state()).toMatchObject({
      rowCount: 2,
      columnCount: 2,
      selectedCellCount: 1,
      canMerge: false,
      canUnmerge: true,
    });
    f.editor.update(
      () => {
        expect(
          f.editor.dispatchCommand(UNMERGE_TABLE_CELL_COMMAND, {
            tableKey: f.tableKey,
          }),
        ).toBe(true);
      },
      { discrete: true },
    );
    expect(f.state()?.canUnmerge).toBe(false);
  });
  it("formats only the validated selected cells and reports mixed alignment", () => {
    const f = fixture();
    f.select(0, 1);
    const beforeText = f.editor
      .getEditorState()
      .read(() => $getRoot().getTextContent());
    f.editor.update(
      () => {
        expect(
          f.editor.dispatchCommand(SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND, {
            tableKey: f.tableKey,
            alignment: "middle",
          }),
        ).toBe(true);
      },
      { discrete: true },
    );
    expect(f.state()?.verticalAlignment).toBe("middle");
    f.editor.getEditorState().read(() => {
      expect($getRoot().getTextContent()).toBe(beforeText);
      const unselected = $getNodeByKey(f.cells[2]!);
      expect(
        $isTableCellNode(unselected) && unselected.getVerticalAlign(),
      ).toBeUndefined();
    });
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[1]!);
        if ($isTableCellNode(cell)) cell.setVerticalAlign("bottom");
      },
      { discrete: true },
    );
    expect(f.state()?.verticalAlignment).toBeNull();
    const before = f.editor.getEditorState().toJSON();
    f.editor.update(
      () => {
        expect(
          f.editor.dispatchCommand(SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND, {
            tableKey: f.tableKey,
            alignment: "invalid" as "top",
          }),
        ).toBe(false);
      },
      { discrete: true },
    );
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    f.editor.setEditable(false);
    expect(
      f.editor.dispatchCommand(SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND, {
        tableKey: f.tableKey,
        alignment: "top",
      }),
    ).toBe(false);
  });
  it("targets the nearest nested table and rejects cross-table ranges", () => {
    const f = fixture();
    let innerKey = "";
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("missing cell");
        const inner = $createTableNodeWithDimensions(1, 1, false);
        innerKey = inner.getKey();
        cell.append(inner);
        inner.getFirstDescendant()?.selectStart();
      },
      { discrete: true },
    );
    expect(f.state()).toMatchObject({
      tableKey: innerKey,
      rowCount: 1,
      columnCount: 1,
    });
    f.editor.update(
      () => {
        const inner = $getNodeByKey(innerKey);
        const outer = $getNodeByKey(f.cells[1]!);
        if (!$isTableNode(inner)) throw new Error("missing nested table");
        const text = inner.getFirstDescendant();
        const selection = text?.selectStart();
        if (!$isTableCellNode(outer) || selection === undefined)
          throw new Error("missing selection");
        selection.focus.set(outer.getKey(), 0, "element");
      },
      { discrete: true },
    );
    expect(f.state()).toBeNull();
  });
});
