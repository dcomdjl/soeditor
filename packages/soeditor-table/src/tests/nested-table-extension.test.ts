import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  INSERT_TABLE_COMMAND,
  TableNode,
} from "@lexical/table";
import { $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

import {
  createTestEditor,
  layoutEditorStateForTest,
  type DocumentLayout,
} from "@soeditor/testing";

import { TableCanvasPluginExtension } from "../canvas/extension.js";
import { TableExtension } from "../extension.js";
import { NestedTablePluginExtension } from "../plugins/nested/index.js";

describe("@soeditor/table nested composition", () => {
  it("keeps nested creation opt-in while both extensions can read official nested nodes", () => {
    const ordinary = createTestEditor(TableExtension);
    const nested = createTestEditor(NestedTablePluginExtension);
    try {
      expect(insertTableInsideFirstCell(ordinary)).toBe(false);
      expect(countTables(ordinary)).toBe(1);

      expect(insertTableInsideFirstCell(nested)).toBe(true);
      expect(countTables(nested)).toBe(2);
    } finally {
      nested.dispose();
      ordinary.dispose();
    }
  });

  it("projects an existing nested table even when new nested creation is disabled", () => {
    const editor = createTestEditor(TableCanvasPluginExtension);
    let innerKey = "";
    try {
      editor.update(
        () => {
          const outer = $createTableNodeWithDimensions(1, 1, false);
          const inner = $createTableNodeWithDimensions(1, 1, false);
          const outerRow = outer.getFirstChild();
          const outerCell = $isTableRowNode(outerRow)
            ? outerRow.getFirstChild()
            : null;
          if (!$isTableCellNode(outerCell)) {
            throw new Error("expected the outer table fixture cell");
          }
          outerCell.append(inner);
          innerKey = inner.getKey();
          $getRoot().clear().append(outer);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 480,
        padding: 0,
        lineHeight: 24,
        measureText: (text) => text.length * 8,
      });
      expect(findGridBlock(layout.blocks, innerKey)?.grid).toBeDefined();
    } finally {
      editor.dispose();
    }
  });
});

function findGridBlock(
  blocks: readonly DocumentLayout["blocks"][number][],
  key: string,
): DocumentLayout["blocks"][number] | null {
  for (const block of blocks) {
    if (block.key === key) {
      return block;
    }
    for (const cell of block.grid?.cells ?? []) {
      const nested = findGridBlock(cell.blocks, key);
      if (nested !== null) {
        return nested;
      }
    }
  }
  return null;
}

function insertTableInsideFirstCell(
  editor: ReturnType<typeof createTestEditor>,
): boolean {
  let handled = false;
  editor.update(
    () => {
      const outer = $createTableNodeWithDimensions(1, 1, false);
      const row = outer.getFirstChild();
      const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
      if (!$isTableCellNode(cell)) {
        throw new Error("expected the official table fixture cell");
      }
      $getRoot().clear().append(outer);
      cell.selectEnd();
      handled = editor.dispatchCommand(INSERT_TABLE_COMMAND, {
        rows: "1",
        columns: "1",
        includeHeaders: false,
      });
    },
    { discrete: true },
  );
  return handled;
}

function countTables(editor: ReturnType<typeof createTestEditor>): number {
  return editor.getEditorState().read(() => {
    let count = 0;
    const visit = (table: TableNode): void => {
      count += 1;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          continue;
        }
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            continue;
          }
          for (const child of cell.getChildren()) {
            if ($isTableNode(child)) {
              visit(child);
            }
          }
        }
      }
    };
    for (const child of $getRoot().getChildren()) {
      if ($isTableNode(child)) {
        visit(child);
      }
    }
    return count;
  });
}
