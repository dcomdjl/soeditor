// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $createTableSelectionFrom,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import { attachDomSurface } from "@soeditor/surface-dom";
import { createTestEditor, projectEditorStateForTest } from "@soeditor/testing";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $setCompositionKey,
  $setSelection,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  UNDO_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import {
  $getCurrentTablePropertiesTarget,
  $isTablePropertiesTargetCurrent,
  $readTablePropertiesTarget,
  registerTablePropertiesCommands,
  SET_TABLE_CELL_PROPERTIES_COMMAND,
  SET_TABLE_PROPERTIES_COMMAND,
  type SetTableCellPropertiesPayload,
} from "../editing/properties.js";
import { NestedTableFullTestExtension } from "./test-extensions.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";
import {
  $getTableBorder,
  $getTableCellBorder,
  $setTableCellBorder,
} from "../document/border-style.js";

function dispatch<T>(
  editor: LexicalEditor,
  command: LexicalCommand<T>,
  payload: T,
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

describe("Table properties target receipts and atomic commands", () => {
  const cleanup: (() => void)[] = [];
  afterEach(() =>
    cleanup
      .splice(0)
      .reverse()
      .forEach((dispose) => dispose()),
  );

  function fixture() {
    const editor = createTestEditor(NestedTableFullTestExtension);
    cleanup.push(
      () => editor.dispose(),
      registerTablePropertiesCommands(editor),
    );
    let tableKey = "";
    let textKey = "";
    const cells: string[] = [];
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
        $getRoot()
          .clear()
          .append(
            table,
            $createParagraphNode().append($createTextNode("outside")),
          );
        $getRoot().getLastChildOrThrow().selectEnd();
      },
      { discrete: true, tag: HISTORY_PUSH_TAG },
    );
    const target = (keys = cells.slice(0, 2)) =>
      editor.getEditorState().read(() => {
        const receipt = $readTablePropertiesTarget(tableKey, keys);
        if (receipt === null) throw new Error("Expected target");
        return receipt;
      });
    return { editor, tableKey, cells, textKey, target };
  }

  it("captures a frozen data-only selection and applies to it after selection moves outside", () => {
    const f = fixture();
    f.editor.update(
      () => {
        const table = $getNodeByKey(f.tableKey);
        const first = $getNodeByKey(f.cells[0]!);
        const last = $getNodeByKey(f.cells[1]!);
        if (
          !$isTableNode(table) ||
          !$isTableCellNode(first) ||
          !$isTableCellNode(last)
        )
          throw new Error("Expected table");
        $setSelection($createTableSelectionFrom(table, first, last));
      },
      { discrete: true },
    );
    const target = f.editor
      .getEditorState()
      .read($getCurrentTablePropertiesTarget)!;
    expect(target).toEqual(f.target());
    expect(Object.isFrozen(target)).toBe(true);
    expect(Object.isFrozen(target.cells)).toBe(true);
    expect(Object.isFrozen(target.cells[0])).toBe(true);
    expect(JSON.stringify(target)).not.toContain("cell 1");
    f.editor.update(
      () => {
        $getRoot().getLastChildOrThrow().selectEnd();
      },
      { discrete: true },
    );
    expect(
      f.editor.getEditorState().read($getCurrentTablePropertiesTarget),
    ).toBeNull();
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target,
        patch: {
          backgroundColor: " #123456 ",
          headerState: 3,
          verticalAlignment: "middle",
        },
      }),
    ).toBe(true);
    expect(
      f
        .target()
        .cells.every(
          (cell) =>
            cell.backgroundColor === "#123456" &&
            cell.headerState === 3 &&
            cell.verticalAlignment === "middle",
        ),
    ).toBe(true);
    expect(
      f
        .target(f.cells.slice(2))
        .cells.every(
          (cell) =>
            cell.backgroundColor === null &&
            cell.headerState === 0 &&
            cell.verticalAlignment === "top",
        ),
    ).toBe(true);
    expect(
      f.editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toContain("cell 1");
  });

  it("keeps each batch in one history step and round-trips official JSON fields", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target: f.target(),
        patch: {
          backgroundColor: "rgba(1, 2, 3, 0.5)",
          headerState: 1,
          verticalAlignment: "bottom",
        },
      }),
    ).toBe(true);
    const cellsUpdated = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, SET_TABLE_PROPERTIES_COMMAND, {
        target: f.target(),
        patch: { rowStriping: true },
      }),
    ).toBe(true);
    const allUpdated = f.editor.getEditorState().toJSON();
    const parsed = f.editor.parseEditorState(allUpdated);
    parsed.read(() => {
      const table = $getRoot().getFirstChild();
      expect($isTableNode(table) && table.getRowStriping()).toBe(true);
      const row = $isTableNode(table) ? table.getFirstChild() : null;
      const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
      expect($isTableCellNode(cell) && cell.getHeaderStyles()).toBe(1);
      expect($isTableCellNode(cell) && cell.getBackgroundColor()).toBe(
        "rgba(1, 2, 3, 0.5)",
      );
    });
    expect(f.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    f.editor.update(() => {}, { discrete: true });
    expect(f.editor.getEditorState().toJSON()).toEqual(cellsUpdated);
    expect(f.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    f.editor.update(() => {}, { discrete: true });
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    expect(f.editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    f.editor.update(() => {}, { discrete: true });
    expect(f.editor.getEditorState().toJSON()).toEqual(cellsUpdated);
  });

  it("stores table defaults and selected-cell border overrides in JSON and history", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, SET_TABLE_PROPERTIES_COMMAND, {
        target: f.target(),
        patch: { border: { color: " #123456 ", width: 2 } },
      }),
    ).toBe(true);
    const tableUpdated = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target: f.target([f.cells[0]!]),
        patch: { border: { color: "#abcdef", width: 3 } },
      }),
    ).toBe(true);
    const updated = f.editor.getEditorState().toJSON();
    f.editor.parseEditorState(updated).read(() => {
      const table = $getRoot().getFirstChild();
      if (!$isTableNode(table)) throw new Error("Expected table");
      const row = table.getFirstChild();
      const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
      if (!$isTableCellNode(cell)) throw new Error("Expected cell");
      expect($getTableBorder(table)).toEqual({ color: "#123456", width: 2 });
      expect($getTableCellBorder(cell)).toEqual({ color: "#abcdef", width: 3 });
    });
    expect(f.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    f.editor.update(() => {}, { discrete: true });
    expect(f.editor.getEditorState().toJSON()).toEqual(tableUpdated);
    expect(f.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    f.editor.update(() => {}, { discrete: true });
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });

  it("rejects a border edit when the selected cell changed after the receipt was captured", () => {
    const f = fixture();
    const stale = f.target([f.cells[0]!]);
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        $setTableCellBorder(cell, { color: "#123456", width: 2 });
      },
      { discrete: true },
    );
    const before = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target: stale,
        patch: { border: { color: "#abcdef", width: 3 } },
      }),
    ).toBe(false);
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
  });

  it("feeds the same stored properties to DOM and Canvas adapters", async () => {
    const f = fixture();
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target: f.target(),
        patch: {
          backgroundColor: "rgb(12, 34, 56)",
          headerState: 1,
          verticalAlignment: "bottom",
          border: { color: "#22aa55", width: 3 },
        },
      }),
    ).toBe(true);
    expect(
      dispatch(f.editor, SET_TABLE_PROPERTIES_COMMAND, {
        target: f.target(),
        patch: {
          rowStriping: true,
          border: { color: "#cc3344", width: 2 },
        },
      }),
    ).toBe(true);
    const grid = projectEditorStateForTest(f.editor).children[0];
    if (grid?.kind !== "block-grid") throw new Error("Expected block grid");
    expect(grid.borderColor).toBe("#cc3344");
    expect(grid.borderWidth).toBe(2);
    expect(grid.cells[0]).toMatchObject({
      verticalAlign: "end",
      textStyle: { fontWeight: 600 },
      chromeStyle: {
        background: { kind: "solid", color: "rgb(12, 34, 56)" },
        collapsedBorderColor: "#22aa55",
        collapsedBorderWidth: 3,
      },
    });
    expect(grid.cells[2]?.chromeStyle?.background).toEqual({
      kind: "solid",
      color: DEFAULT_TABLE_VISUAL_THEME.stripedSurface,
    });
    const root = document.createElement("div");
    document.body.append(root);
    const surface = attachDomSurface(f.editor, { mode: "dom", root });
    cleanup.push(
      () => root.remove(),
      () => surface.dispose(),
    );
    await surface.ready;
    expect(
      root.querySelector("table")?.getAttribute("data-lexical-row-striping"),
    ).toBe("true");
    expect(root.querySelectorAll("th")).toHaveLength(2);
    expect(root.querySelector("th")?.style.backgroundColor).toBe(
      "rgb(12, 34, 56)",
    );
    expect(root.querySelector("th")?.style.verticalAlign).toBe("bottom");
  });

  it("rejects stale attributes atomically while allowing unrelated body changes", () => {
    const f = fixture();
    const target = f.target();
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[1]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cell.setBackgroundColor("#ffffff");
      },
      { discrete: true },
    );
    const changed = f.editor.getEditorState().toJSON();
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target,
        patch: { headerState: 2 },
      }),
    ).toBe(false);
    expect(
      dispatch(f.editor, SET_TABLE_PROPERTIES_COMMAND, {
        target,
        patch: { rowStriping: true },
      }),
    ).toBe(false);
    expect(f.editor.getEditorState().toJSON()).toEqual(changed);
    const current = f.target();
    f.editor.update(
      () => {
        const cell = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cell.append($createParagraphNode().append($createTextNode("new text")));
      },
      { discrete: true },
    );
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target: current,
        patch: { backgroundColor: null },
      }),
    ).toBe(true);
    expect(
      f.target().cells.every((cell) => cell.backgroundColor === null),
    ).toBe(true);
  });

  it.each([
    { backgroundColor: "var(--host-color)" },
    { backgroundColor: "hsl(0, 50%, 50%)" },
    { backgroundColor: "" },
    { backgroundColor: undefined },
    { headerState: 4 },
    { verticalAlignment: "center" },
    { borderWidth: "2px", headerState: 1 },
    { border: { color: "var(--host-color)", width: 2 } },
    { border: { color: "#123456", width: 9 } },
    { border: undefined },
    {},
  ])(
    "rejects invalid/unsupported patches without a partial batch: %j",
    (patch) => {
      const f = fixture();
      const before = f.editor.getEditorState().toJSON();
      expect(
        dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
          target: f.target(),
          patch,
        } as SetTableCellPropertiesPayload),
      ).toBe(false);
      expect(f.editor.getEditorState().toJSON()).toEqual(before);
    },
  );

  it("rejects unknown targets, duplicate keys, nested ownership and stale placement", () => {
    const f = fixture();
    let nestedCell = "";
    f.editor.update(
      () => {
        const outer = $getNodeByKey(f.cells[0]!);
        if (!$isTableCellNode(outer)) throw new Error("Expected cell");
        const nested = $createTableNodeWithDimensions(1, 1, false);
        const nestedRow = nested.getFirstChild();
        if (!$isTableRowNode(nestedRow)) throw new Error("Expected nested row");
        nestedCell = nestedRow.getFirstChildOrThrow().getKey();
        outer.append(nested);
        nested.getFirstDescendant()?.selectStart();
      },
      { discrete: true },
    );
    f.editor.getEditorState().read(() => {
      expect($readTablePropertiesTarget(f.tableKey, [nestedCell])).toBeNull();
      expect($readTablePropertiesTarget("missing", [])).toBeNull();
      expect($getCurrentTablePropertiesTarget()?.cells[0]?.cellKey).toBe(
        nestedCell,
      );
    });
    const target = f.target();
    // Duplicate keys are rejected once, at the command payload boundary.
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target: { ...target, cells: [target.cells[0]!, target.cells[0]!] },
        patch: { headerState: 1 },
      }),
    ).toBe(false);
    f.editor.update(
      () => {
        const table = $getNodeByKey(f.tableKey);
        if (!$isTableNode(table)) throw new Error("Expected table");
        table.getFirstChildOrThrow().insertBefore(table.getLastChildOrThrow());
      },
      { discrete: true },
    );
    expect(
      f.editor
        .getEditorState()
        .read(() => $isTablePropertiesTargetCurrent(target)),
    ).toBe(false);
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target,
        patch: { headerState: 1 },
      }),
    ).toBe(false);
    const live = f.target();
    f.editor.update(
      () => {
        $getNodeByKey(f.tableKey)?.remove();
      },
      { discrete: true },
    );
    expect(
      dispatch(f.editor, SET_TABLE_PROPERTIES_COMMAND, {
        target: live,
        patch: { rowStriping: true },
      }),
    ).toBe(false);
  });

  it("checks readonly/composition at command time and accepts table-only receipts", () => {
    const f = fixture();
    const target = f.target([]);
    f.editor.setEditable(false);
    expect(
      dispatch(f.editor, SET_TABLE_PROPERTIES_COMMAND, {
        target,
        patch: { rowStriping: true },
      }),
    ).toBe(false);
    f.editor.setEditable(true);
    f.editor.update(
      () => {
        $setCompositionKey(f.textKey);
      },
      { discrete: true },
    );
    expect(
      dispatch(f.editor, SET_TABLE_PROPERTIES_COMMAND, {
        target,
        patch: { rowStriping: true },
      }),
    ).toBe(false);
    f.editor.update(
      () => {
        $setCompositionKey(null);
      },
      { discrete: true },
    );
    expect(
      dispatch(f.editor, SET_TABLE_CELL_PROPERTIES_COMMAND, {
        target,
        patch: { headerState: 1 },
      }),
    ).toBe(false);
    expect(
      dispatch(f.editor, SET_TABLE_PROPERTIES_COMMAND, {
        target,
        patch: { rowStriping: true },
      }),
    ).toBe(true);
    expect(f.target([]).rowStriping).toBe(true);
  });
});
