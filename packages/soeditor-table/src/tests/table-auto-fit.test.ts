import { $createTableNodeWithDimensions, $isTableNode } from "@lexical/table";
import { $getNodeByKey, $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

import { createTestEditor, layoutEditorStateForTest } from "@soeditor/testing";

import { APPEND_TABLE_COLUMN_COMMAND } from "../editing/commands.js";
import { TableFullTestExtension } from "./test-extensions.js";

const measureText = (text: string): number => text.length * 8;

describe("@soeditor/table automatic column fitting", () => {
  it("retains complete auto tracks and reserves a separate scrollbar gutter when the minimum exceeds the viewport", () => {
    const editor = createTestEditor(TableFullTestExtension);
    try {
      editor.update(
        () =>
          $getRoot()
            .clear()
            .append($createTableNodeWithDimensions(1, 30, false)),
        { discrete: true },
      );
      const before = editor.getEditorState().toJSON();
      const layout = layoutEditorStateForTest(editor, {
        width: 600,
        padding: 0,
        lineHeight: 20,
        measureText,
      });
      const block = layout.blocks[0]!;
      expect(block.grid!.width).toBe(720);
      expect(block.grid!.inlineViewportWidth).toBe(600);
      expect(block.box.marginBox.height).toBeGreaterThan(block.grid!.height);
      expect(block.box.style.padding.bottom).toBe(
        block.box.marginBox.height - block.grid!.height,
      );
      expect(editor.getEditorState().toJSON()).toEqual(before);
    } finally {
      editor.dispose();
    }
  });
  it("redistributes unpersisted columns without changing the table width", () => {
    const editor = createTestEditor(TableFullTestExtension);
    let tableKey = "";
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 2, false);
          tableKey = table.getKey();
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const before = gridLayout(editor, 320);
      expect(before.width).toBe(320);
      expect(before.columnOffsets).toEqual([0, 160, 320]);
      expect(readColumnWidths(editor, tableKey)).toBeUndefined();

      expect(
        editor.dispatchCommand(APPEND_TABLE_COLUMN_COMMAND, { tableKey }),
      ).toBe(true);
      editor.read(() => undefined);

      const after = gridLayout(editor, 320);
      expect(after.width).toBe(320);
      expect(after.columnOffsets).toHaveLength(4);
      expect(after.columnOffsets[1]).toBeCloseTo(320 / 3);
      expect(after.columnOffsets[2]).toBeCloseTo((320 / 3) * 2);
      expect(after.columnOffsets[3]).toBe(320);
      expect(readColumnWidths(editor, tableKey)).toBeUndefined();
    } finally {
      editor.dispose();
    }
  });

  it("overflows only after automatic tracks reach their structural minimum", () => {
    const editor = createTestEditor(TableFullTestExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createTableNodeWithDimensions(1, 30, false));
        },
        { discrete: true },
      );

      const grid = gridLayout(editor, 600);
      expect(grid.width).toBe(30 * 24);
      expect(
        grid.columnOffsets.slice(1).map((end, index) => {
          const start = grid.columnOffsets[index] ?? 0;
          return end - start;
        }),
      ).toEqual(Array.from({ length: 30 }, () => 24));
    } finally {
      editor.dispose();
    }
  });
});

function gridLayout(
  editor: ReturnType<typeof createTestEditor>,
  width: number,
) {
  const grid = layoutEditorStateForTest(editor, {
    width,
    padding: 0,
    lineHeight: 20,
    measureText,
  }).blocks[0]?.grid;
  if (grid === undefined) {
    throw new Error("expected Table block-grid layout");
  }
  return grid;
}

function readColumnWidths(
  editor: ReturnType<typeof createTestEditor>,
  tableKey: string,
): readonly number[] | undefined {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error(`expected TableNode ${tableKey}`);
    }
    return table.getColWidths();
  });
}
