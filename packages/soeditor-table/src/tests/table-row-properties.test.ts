// @vitest-environment happy-dom
import {
  $createTableNodeWithDimensions,
  $createTableRowNode,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  type TableRowNode,
} from "@lexical/table";
import { createTestEditor } from "@soeditor/testing";
import {
  $getNodeByKey,
  $getRoot,
  $setCompositionKey,
  HISTORY_PUSH_TAG,
  UNDO_COMMAND,
  REDO_COMMAND,
  type LexicalEditor,
} from "lexical";
import { describe, expect, it } from "vitest";

import {
  $findTableRowPropertiesViolation,
  $getTableRowProperties,
  $setTableRowProperties,
  $setTableRowsProperties,
  $setTableRowVisibleByName,
  registerTableRowPropertiesValidation,
} from "../document/row-properties.js";
import {
  $readTableRowPropertiesTarget,
  registerTableRowPropertiesCommands,
  SET_TABLE_ROW_PROPERTIES_COMMAND,
  type SetTableRowPropertiesPayload,
} from "../editing/row-properties.js";
import { TableEditingPluginExtension } from "../plugins/editing/index.js";

function fixture(merged = false) {
  const editor = createTestEditor(TableEditingPluginExtension);
  const disposeCommand = registerTableRowPropertiesCommands(editor);
  let tableKey = "";
  let rowKeys: string[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(3, 2, false);
      $getRoot().clear().append(table);
      const rows = table.getChildren().filter($isTableRowNode);
      tableKey = table.getKey();
      rowKeys = rows.map((row) => row.getKey());
      if (merged) {
        const cell = rows[0]!.getFirstChildOrThrow();
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cell.setRowSpan(2);
        rows[1]!.getFirstChildOrThrow().remove();
      }
    },
    { discrete: true, tag: HISTORY_PUSH_TAG },
  );
  return {
    editor,
    tableKey,
    rowKeys,
    dispose: () => {
      disposeCommand();
      editor.dispose();
    },
  };
}

function row(key: string): TableRowNode {
  const node = $getNodeByKey(key);
  if (!$isTableRowNode(node)) throw new Error("Expected row");
  return node;
}

function properties(editor: LexicalEditor, key: string) {
  return editor.getEditorState().read(() => $getTableRowProperties(row(key)));
}

function payload(
  editor: LexicalEditor,
  tableKey: string,
  rowKeys: string[],
  patch: SetTableRowPropertiesPayload["patch"],
): SetTableRowPropertiesPayload {
  const target = editor
    .getEditorState()
    .read(() => $readTableRowPropertiesTarget(tableKey, rowKeys));
  if (target === null) throw new Error("Expected target");
  return { target, patch };
}

function dispatch(
  editor: LexicalEditor,
  value: SetTableRowPropertiesPayload,
): boolean {
  let result = false;
  editor.update(
    () => {
      result = editor.dispatchCommand(SET_TABLE_ROW_PROPERTIES_COMMAND, value);
    },
    { discrete: true },
  );
  return result;
}

/** The RootNode-transform invariant, evaluated on a parsed (untransformed) state. */
function $assertTableRowProperties(): void {
  const violation = $findTableRowPropertiesViolation([]);
  if (violation !== null) throw new Error(violation);
}

describe("table row properties", () => {
  it("stores immutable current NodeState on the official row and round trips JSON", () => {
    const f = fixture();
    try {
      expect(properties(f.editor, f.rowKeys[0]!)).toEqual({
        name: "",
        visible: true,
      });
      expect(
        dispatch(
          f.editor,
          payload(f.editor, f.tableKey, [f.rowKeys[0]!], {
            name: " section ",
            visible: false,
          }),
        ),
      ).toBe(true);
      const parsed = f.editor.parseEditorState(
        f.editor.getEditorState().toJSON(),
      );
      parsed.read(() => {
        $assertTableRowProperties();
        const table = $getRoot().getFirstChildOrThrow();
        if (!$isTableNode(table)) throw new Error("Expected table");
        const props = $getTableRowProperties(
          row(table.getFirstChildOrThrow().getKey()),
        );
        expect(props).toEqual({ name: "section", visible: false });
        expect(Object.isFrozen(props)).toBe(true);
      });
      expect(JSON.stringify(parsed.toJSON())).toContain(
        "soeditorTableRowProperties",
      );
      expect(JSON.stringify(parsed.toJSON())).not.toContain("v-tablerow");
    } finally {
      f.dispose();
    }
  });

  it("rejects malformed current JSON, untrimmed names and duplicate imported names", () => {
    const f = fixture();
    try {
      for (const value of [
        null,
        { name: "x" },
        { name: "x", visible: 1 },
        { name: " x ", visible: true },
        { name: "x", visible: true, old: true },
      ]) {
        const json = JSON.parse(
          JSON.stringify(f.editor.getEditorState().toJSON()),
        );
        json.root.children[0].children[0].$ = {
          soeditorTableRowProperties: value,
        };
        expect(() =>
          f.editor.parseEditorState(json).read($assertTableRowProperties),
        ).toThrow("trimmed name and boolean visible");
      }
      const json = JSON.parse(
        JSON.stringify(f.editor.getEditorState().toJSON()),
      );
      for (const r of json.root.children[0].children)
        r.$ = {
          soeditorTableRowProperties: { name: "duplicate", visible: true },
        };
      expect(() =>
        f.editor.parseEditorState(json).read($assertTableRowProperties),
      ).toThrow("unique");
    } finally {
      f.dispose();
    }
  });

  it("rejects single-row visibility across rowspan and commits a complete group atomically", () => {
    const f = fixture(true);
    try {
      const before = JSON.stringify(f.editor.getEditorState().toJSON());
      expect(
        dispatch(
          f.editor,
          payload(f.editor, f.tableKey, [f.rowKeys[1]!], { visible: false }),
        ),
      ).toBe(false);
      expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(before);
      expect(
        dispatch(
          f.editor,
          payload(f.editor, f.tableKey, f.rowKeys.slice(0, 2), {
            visible: false,
          }),
        ),
      ).toBe(true);
      expect(f.rowKeys.map((key) => properties(f.editor, key).visible)).toEqual(
        [false, false, true],
      );
      f.editor.getEditorState().read($assertTableRowProperties);
    } finally {
      f.dispose();
    }
  });

  it("enforces unique names across tables and permits atomic swaps", () => {
    const f = fixture();
    try {
      let otherKey = "";
      f.editor.update(
        () => {
          const other = $createTableNodeWithDimensions(1, 1, false);
          $getRoot().append(other);
          otherKey = other.getFirstChildOrThrow().getKey();
          $setTableRowProperties(row(otherKey), {
            name: "unique",
            visible: true,
          });
          $setTableRowProperties(row(f.rowKeys[0]!), {
            name: "first",
            visible: true,
          });
        },
        { discrete: true },
      );
      expect(
        dispatch(
          f.editor,
          payload(f.editor, f.tableKey, [f.rowKeys[0]!], { name: "unique" }),
        ),
      ).toBe(false);
      f.editor.update(
        () => {
          $setTableRowsProperties([
            {
              row: row(otherKey),
              properties: { name: "first", visible: true },
            },
            {
              row: row(f.rowKeys[0]!),
              properties: { name: "unique", visible: true },
            },
          ]);
          expect($setTableRowVisibleByName(" unique ", false)).toBe(true);
          expect($setTableRowVisibleByName("missing", false)).toBe(false);
        },
        { discrete: true },
      );
      expect(properties(f.editor, f.rowKeys[0]!)).toEqual({
        name: "unique",
        visible: false,
      });
    } finally {
      f.dispose();
    }
  });

  it("rejects stale attributes and changed topology while allowing selection changes", () => {
    const f = fixture();
    try {
      const stale = payload(f.editor, f.tableKey, [f.rowKeys[0]!], {
        visible: false,
      });
      expect(
        dispatch(
          f.editor,
          payload(f.editor, f.tableKey, [f.rowKeys[0]!], { name: "changed" }),
        ),
      ).toBe(true);
      expect(dispatch(f.editor, stale)).toBe(false);
      const moved = payload(f.editor, f.tableKey, [f.rowKeys[0]!], {
        visible: false,
      });
      f.editor.update(
        () => row(f.rowKeys[1]!).insertAfter(row(f.rowKeys[0]!)),
        { discrete: true },
      );
      expect(dispatch(f.editor, moved)).toBe(false);
      const valid = payload(f.editor, f.tableKey, [f.rowKeys[0]!], {
        visible: false,
      });
      f.editor.update(() => row(f.rowKeys[2]!).selectStart(), {
        discrete: true,
      });
      expect(dispatch(f.editor, valid)).toBe(true);
    } finally {
      f.dispose();
    }
  });

  it("rejects malformed payloads, readonly and composition edits without writes", () => {
    const f = fixture();
    try {
      const valid = payload(f.editor, f.tableKey, [f.rowKeys[0]!], {
        visible: false,
      });
      const before = JSON.stringify(f.editor.getEditorState().toJSON());
      for (const value of [
        null,
        {},
        { ...valid, patch: {} },
        { ...valid, patch: { visible: 0 } },
        { ...valid, patch: { css: "none" } },
        { ...valid, target: { ...valid.target, rows: [null] } },
      ]) {
        expect(dispatch(f.editor, value as SetTableRowPropertiesPayload)).toBe(
          false,
        );
      }
      f.editor.setEditable(false);
      expect(dispatch(f.editor, valid)).toBe(false);
      f.editor.setEditable(true);
      f.editor.update(() => $setCompositionKey(f.rowKeys[0]!), {
        discrete: true,
      });
      expect(dispatch(f.editor, valid)).toBe(false);
      f.editor.update(() => $setCompositionKey(null), { discrete: true });
      expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(before);
    } finally {
      f.dispose();
    }
  });

  it("keeps a multi-row update in one undo history step", () => {
    const f = fixture(true);
    try {
      const before = JSON.stringify(f.editor.getEditorState().toJSON());
      expect(
        dispatch(
          f.editor,
          payload(f.editor, f.tableKey, f.rowKeys.slice(0, 2), {
            visible: false,
          }),
        ),
      ).toBe(true);
      const after = JSON.stringify(f.editor.getEditorState().toJSON());
      f.editor.dispatchCommand(UNDO_COMMAND, undefined);
      f.editor.update(() => {}, { discrete: true });
      expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(before);
      f.editor.dispatchCommand(REDO_COMMAND, undefined);
      f.editor.update(() => {}, { discrete: true });
      expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(after);
    } finally {
      f.dispose();
    }
  });

  it("allows properties to be initialized before attachment", () => {
    const f = fixture();
    try {
      f.editor.update(
        () => {
          const newRow = $createTableRowNode();
          $setTableRowProperties(newRow, {
            name: "unattached",
            visible: false,
          });
          expect($getTableRowProperties(newRow)).toEqual({
            name: "unattached",
            visible: false,
          });
        },
        { discrete: true },
      );
    } finally {
      f.dispose();
    }
  });

  it("validates raw structural edits at the end of an update", () => {
    const f = fixture();
    const unregister = registerTableRowPropertiesValidation(f.editor);
    try {
      f.editor.update(
        () =>
          $setTableRowProperties(row(f.rowKeys[1]!), {
            name: "",
            visible: false,
          }),
        { discrete: true },
      );
      const before = JSON.stringify(f.editor.getEditorState().toJSON());
      expect(() =>
        f.editor.update(
          () => {
            const origin = row(f.rowKeys[0]!).getFirstChildOrThrow();
            if (!$isTableCellNode(origin)) throw new Error("Expected cell");
            origin.setRowSpan(2);
            row(f.rowKeys[1]!).getFirstChildOrThrow().remove();
          },
          { discrete: true },
        ),
      ).toThrow("same visibility");
      expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(before);
    } finally {
      unregister();
      f.dispose();
    }
  });
});
