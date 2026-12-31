import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import { $getRoot, type LexicalEditor } from "lexical";
import { describe, expect, it } from "vitest";

import { createTestEditor } from "@soeditor/testing";

import { $readTableTopology } from "../document/live-table-topology.js";
import { createTableStructureSnapshot } from "../document/table-structure-snapshot.js";
import { TableExtension } from "../extension.js";
import {
  createTableFragmentationIntent,
  type TableFragmentationIntent,
  type TableRepeatedHeaderRows,
} from "../fragmentation/intent.js";

describe("@soeditor/table fragmentation intent", () => {
  it("compiles independent cell flow policy for a spanning topology", () => {
    const editor = createTestEditor(TableExtension);
    let rowSpanningKey = "";
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(4, 2, false);
          const firstRow = table.getChildAtIndex(0);
          const secondRow = table.getChildAtIndex(1);
          if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
            throw new Error("expected table rows");
          }
          const rowSpanning = firstRow.getChildAtIndex(0);
          const rowCovered = secondRow.getChildAtIndex(0);
          if (!$isTableCellNode(rowSpanning) || !$isTableCellNode(rowCovered)) {
            throw new Error("expected table cells");
          }
          rowSpanning.setRowSpan(2);
          rowSpanningKey = rowSpanning.getKey();
          rowCovered.remove();
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const intent = readFirstTableIntent(editor);
      // Cells are parallel flows: no row seams, continuation groups or
      // nested prefixes are compiled.
      expect(Object.keys(intent).sort()).toEqual(["cells", "rowFragmentation"]);
      expect(intent.rowFragmentation).toHaveLength(4);
      expect(intent.cells.find(({ key }) => key === rowSpanningKey)).toEqual({
        key: rowSpanningKey,
        row: 0,
        column: 0,
        rowSpan: 2,
        columnSpan: 1,
        fragmentation: {
          breakInside: "auto",
          minimumStartUnits: 1,
          minimumEndUnits: 1,
          fragmentEdges: { blockStart: "paint", blockEnd: "paint" },
        },
      });
      expect(Object.isFrozen(intent)).toBe(true);
      expect(Object.isFrozen(intent.cells)).toBe(true);
      expect(Object.isFrozen(intent.cells[0]?.fragmentation)).toBe(true);
    } finally {
      editor.dispose();
    }
  });

  it("declares repeated leading headers independently from header styling and row policy", () => {
    const editor = createTestEditor(TableExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createTableNodeWithDimensions(3, 2, true));
        },
        { discrete: true },
      );
      const repeated = readFirstTableIntent(editor, "repeat-leading");
      expect(repeated.continuationPrefixRows).toEqual({
        startRow: 0,
        endRow: 1,
      });
      expect(Object.isFrozen(repeated.continuationPrefixRows)).toBe(true);
      expect(repeated.rowFragmentation).toEqual([
        { breakInside: "auto" },
        { breakInside: "auto" },
        { breakInside: "auto" },
      ]);
      expect(
        repeated.cells.every(
          ({ fragmentation }) => fragmentation.breakInside === "auto",
        ),
      ).toBe(true);
      expect(
        readFirstTableIntent(editor, "none").continuationPrefixRows,
      ).toBeUndefined();
    } finally {
      editor.dispose();
    }
  });
});

function readFirstTableIntent(
  editor: LexicalEditor,
  repeatedHeaderRows?: TableRepeatedHeaderRows,
): TableFragmentationIntent {
  return editor.getEditorState().read(() => {
    const table = $getRoot().getFirstChild();
    if (!$isTableNode(table)) {
      throw new Error("expected root table");
    }
    const structure = createTableStructureSnapshot($readTableTopology(table));
    return createTableFragmentationIntent(structure, repeatedHeaderRows);
  });
}
