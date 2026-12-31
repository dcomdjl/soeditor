import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  type TableRowNode,
} from "@lexical/table";
import {
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  $setCompositionKey,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  UNDO_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";
import { describe, expect, it } from "vitest";

import { createTestEditor } from "@soeditor/testing";

import {
  $getTableRowBreakInside,
  $setTableRowBreakInside,
  type TableRowBreakInside,
} from "../index.js";
import { createTableStructureSnapshot } from "../document/table-structure-snapshot.js";
import { $readTableTopology } from "../document/live-table-topology.js";
import { createTableFragmentationIntent } from "../fragmentation/intent.js";
import {
  SET_TABLE_ROW_BREAK_INSIDE_COMMAND,
  TableEditingPluginExtension,
} from "../plugins/editing/index.js";

function createFixture() {
  const editor = createTestEditor(TableEditingPluginExtension);
  let tableKey = "";
  let rowKey = "";
  let otherRowKey = "";
  let textKey = "";
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(2, 1, false);
      const row = table.getFirstChild();
      const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
      if (!$isTableRowNode(row) || !$isTableCellNode(cell)) {
        throw new Error("Expected table fixture");
      }
      const text = $createTextNode("row content");
      const paragraph = cell.getFirstChildOrThrow();
      if (!$isElementNode(paragraph)) throw new Error("Expected paragraph");
      paragraph.clear().append(text);
      const other = $createTableNodeWithDimensions(1, 1, false);
      $getRoot().clear().append(table, other);
      tableKey = table.getKey();
      rowKey = row.getKey();
      otherRowKey = other.getFirstChildOrThrow().getKey();
      textKey = text.getKey();
      text.select();
    },
    { discrete: true, tag: HISTORY_PUSH_TAG },
  );
  return { editor, tableKey, rowKey, otherRowKey, textKey };
}

function requireRow(key: string): TableRowNode {
  const row = $getNodeByKey(key);
  if (!$isTableRowNode(row)) throw new Error("Expected table row");
  return row;
}

function dispatch<T>(
  editor: LexicalEditor,
  command: LexicalCommand<T>,
  payload: NoInfer<T>,
): boolean {
  let result = false;
  editor.update(
    () => {
      result = editor.dispatchCommand(command, payload);
    },
    { discrete: true },
  );
  return result;
}

function readPolicy(
  editor: LexicalEditor,
  rowKey: string,
): TableRowBreakInside {
  return editor
    .getEditorState()
    .read(() => $getTableRowBreakInside(requireRow(rowKey)));
}

function flush(editor: LexicalEditor): void {
  editor.update(() => {}, { discrete: true });
}

describe("@soeditor/table row pagination policy", () => {
  it("defaults old rows to auto and serializes avoid on the official row NodeState", () => {
    const { editor, tableKey, rowKey } = createFixture();
    try {
      expect(readPolicy(editor, rowKey)).toBe("auto");
      expect(JSON.stringify(editor.getEditorState().toJSON())).not.toContain(
        "soeditorTableRowBreakInside",
      );
      expect(
        dispatch(editor, SET_TABLE_ROW_BREAK_INSIDE_COMMAND, {
          tableKey,
          rowKey,
          breakInside: "avoid",
        }),
      ).toBe(true);
      const json = editor.getEditorState().toJSON();
      expect(JSON.stringify(json)).toContain(
        '"soeditorTableRowBreakInside":"avoid"',
      );
      const parsed = editor.parseEditorState(json);
      parsed.read(() => {
        const table = $getRoot().getFirstChild();
        const row = $isTableNode(table) ? table.getFirstChild() : null;
        if (!$isTableRowNode(row)) throw new Error("Expected imported row");
        expect($getTableRowBreakInside(row)).toBe("avoid");
        expect(row.getType()).toBe("tablerow");
      });
      expect(
        dispatch(editor, SET_TABLE_ROW_BREAK_INSIDE_COMMAND, {
          tableKey,
          rowKey,
          breakInside: "auto",
        }),
      ).toBe(true);
      expect(JSON.stringify(editor.getEditorState().toJSON())).not.toContain(
        "soeditorTableRowBreakInside",
      );
    } finally {
      editor.dispose();
    }
  });

  it("keeps policy changes as individual undoable history steps", () => {
    const { editor, tableKey, rowKey } = createFixture();
    try {
      const before = JSON.stringify(editor.getEditorState().toJSON());
      expect(
        dispatch(editor, SET_TABLE_ROW_BREAK_INSIDE_COMMAND, {
          tableKey,
          rowKey,
          breakInside: "avoid",
        }),
      ).toBe(true);
      const after = JSON.stringify(editor.getEditorState().toJSON());
      expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
      flush(editor);
      expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
      expect(editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
      flush(editor);
      expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(after);
      expect(
        dispatch(editor, SET_TABLE_ROW_BREAK_INSIDE_COMMAND, {
          tableKey,
          rowKey,
          breakInside: "avoid",
        }),
      ).toBe(false);
    } finally {
      editor.dispose();
    }
  });

  it("rejects wrong ownership, stale rows, malformed payloads, readonly and composition", () => {
    const { editor, tableKey, rowKey, otherRowKey, textKey } = createFixture();
    const payload = { tableKey, rowKey, breakInside: "avoid" as const };
    try {
      const before = JSON.stringify(editor.getEditorState().toJSON());
      for (const rejected of [
        { ...payload, rowKey: otherRowKey },
        { ...payload, rowKey: "missing" },
        { ...payload, breakInside: "never" },
        { ...payload, rowKey: 1 },
        null,
      ]) {
        expect(
          dispatch(
            editor,
            SET_TABLE_ROW_BREAK_INSIDE_COMMAND,
            rejected as typeof payload,
          ),
        ).toBe(false);
      }
      editor.setEditable(false);
      expect(
        dispatch(editor, SET_TABLE_ROW_BREAK_INSIDE_COMMAND, payload),
      ).toBe(false);
      editor.setEditable(true);
      editor.update(
        () => {
          $setCompositionKey(textKey);
        },
        { discrete: true },
      );
      expect(
        dispatch(editor, SET_TABLE_ROW_BREAK_INSIDE_COMMAND, payload),
      ).toBe(false);
      editor.update(
        () => {
          $setCompositionKey(null);
        },
        { discrete: true },
      );
      expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
      editor.update(
        () => {
          requireRow(rowKey).remove();
        },
        { discrete: true },
      );
      expect(
        dispatch(editor, SET_TABLE_ROW_BREAK_INSIDE_COMMAND, payload),
      ).toBe(false);
    } finally {
      editor.dispose();
    }
  });

  it("rejects malformed serialized policy and validates direct setter input", () => {
    const { editor, rowKey } = createFixture();
    try {
      expect(() =>
        editor.getEditorState().read(() => {
          $setTableRowBreakInside(
            requireRow(rowKey),
            "never" as TableRowBreakInside,
          );
        }),
      ).toThrow('Table row breakInside must be "auto" or "avoid"');
      const json = JSON.parse(JSON.stringify(editor.getEditorState().toJSON()));
      json.root.children[0].children[0].$ = {
        soeditorTableRowBreakInside: "never",
      };
      const parsed = editor.parseEditorState(json);
      expect(() =>
        parsed.read(() => {
          const table = $getRoot().getFirstChild();
          const row = $isTableNode(table) ? table.getFirstChild() : null;
          if (!$isTableRowNode(row)) throw new Error("Expected row");
          $getTableRowBreakInside(row);
        }),
      ).toThrow('Table row breakInside must be "auto" or "avoid"');
    } finally {
      editor.dispose();
    }
  });

  it("projects immutable explicit row policy into the fragmentation intent", () => {
    const { editor, tableKey, rowKey } = createFixture();
    const read = () =>
      editor.getEditorState().read(() => {
        const table = $getNodeByKey(tableKey);
        if (!$isTableNode(table)) throw new Error("Expected table");
        const structure = tableStructureOf(table);
        return { structure, intent: createTableFragmentationIntent(structure) };
      });
    try {
      const before = read();
      expect(before.structure.rowBreakInside).toEqual(["auto", "auto"]);
      expect(
        dispatch(editor, SET_TABLE_ROW_BREAK_INSIDE_COMMAND, {
          tableKey,
          rowKey,
          breakInside: "avoid",
        }),
      ).toBe(true);
      const after = read();
      expect(after.structure.rowBreakInside).toEqual(["avoid", "auto"]);
      expect(Object.isFrozen(after.structure.rowBreakInside)).toBe(true);
      expect(after.intent.rowFragmentation).toEqual([
        { breakInside: "avoid" },
        { breakInside: "auto" },
      ]);
      expect(Object.isFrozen(after.intent.rowFragmentation[0])).toBe(true);
      expect(before.intent.rowFragmentation).toEqual([
        { breakInside: "auto" },
        { breakInside: "auto" },
      ]);
      expect(before.structure.rowBreakInside).toEqual(["auto", "auto"]);
    } finally {
      editor.dispose();
    }
  });
});
// @vitest-environment happy-dom

function tableStructureOf(table: Parameters<typeof $readTableTopology>[0]) {
  return createTableStructureSnapshot($readTableTopology(table));
}
