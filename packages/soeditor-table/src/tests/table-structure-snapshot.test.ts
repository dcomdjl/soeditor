import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  TableCellHeaderStates,
} from "@lexical/table";
import { $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

import { createTestEditor } from "@soeditor/testing";

import { NestedTablePluginExtension } from "../document/nested-table-extension.js";
import { $readTableTopology } from "../document/live-table-topology.js";
import { createTableStructureSnapshot } from "../document/table-structure-snapshot.js";

describe("@soeditor/table structure snapshot", () => {
  it("projects one deep-frozen structural truth without copying live nodes or cell text", () => {
    const editor = createTestEditor(NestedTablePluginExtension);
    let tableKey = "";
    let firstCellKey = "";
    let nestedTableKey = "";

    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(2, 2, false);
          tableKey = table.getKey();
          table.setColWidths([96, 144]);
          const firstRow = table.getFirstChild();
          if (!$isTableRowNode(firstRow)) {
            throw new Error("expected first table row");
          }
          firstRow.setHeight(52);
          const firstCell = firstRow.getFirstChild();
          if (!$isTableCellNode(firstCell)) {
            throw new Error("expected first table cell");
          }
          firstCellKey = firstCell.getKey();
          firstCell.setHeaderStyles(TableCellHeaderStates.ROW);
          const nested = $createTableNodeWithDimensions(1, 1, false);
          nestedTableKey = nested.getKey();
          firstCell.append(nested);
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      editor.getEditorState().read(() => {
        const table = $getRoot().getFirstChild();
        if (!$isTableNode(table)) {
          throw new Error("expected root table");
        }
        const topology = $readTableTopology(table);
        const snapshot = createTableStructureSnapshot(topology);
        const firstCell = snapshot.cells.find(
          (cell) => cell.key === firstCellKey,
        );

        expect(snapshot.tableKey).toBe(tableKey);
        expect(snapshot.rowCount).toBe(2);
        expect(snapshot.columnCount).toBe(2);
        expect(snapshot.columnWidths).toEqual([96, 144]);
        expect(snapshot.rowHeights).toEqual([52, undefined]);
        expect(snapshot.mapCellKeys).toHaveLength(2);
        expect(snapshot.mapCellKeys.every((row) => row.length === 2)).toBe(
          true,
        );
        expect(firstCell).toMatchObject({
          row: 0,
          column: 0,
          rowSpan: 1,
          columnSpan: 1,
          headerState: TableCellHeaderStates.ROW,
          nestedTableKeys: [nestedTableKey],
        });
        expect(Object.isFrozen(snapshot)).toBe(true);
        expect(Object.isFrozen(snapshot.cells)).toBe(true);
        expect(Object.isFrozen(snapshot.cells[0])).toBe(true);
        expect(Object.isFrozen(snapshot.mapCellKeys)).toBe(true);
        expect(Object.isFrozen(snapshot.mapCellKeys[0])).toBe(true);
        expect(Object.isFrozen(snapshot.rowHeights)).toBe(true);
        expect(Object.isFrozen(snapshot.columnWidths)).toBe(true);
        expect("table" in snapshot).toBe(false);
        expect("rows" in snapshot).toBe(false);
        expect("text" in snapshot.cells[0]!).toBe(false);
      });
    } finally {
      editor.dispose();
    }
  });
});
