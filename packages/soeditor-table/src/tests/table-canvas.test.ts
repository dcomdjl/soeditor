import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
  $isTableSelection,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isTextNode,
  configExtension,
  defineExtension,
  type LexicalEditor,
} from "lexical";
import { describe, expect, it } from "vitest";

import type { CanvasBlockGridSelectionPayload } from "@soeditor/surface-canvas/extension";
import {
  createTestEditor,
  layoutEditorStateForTest,
  projectEditorStateForTest,
  type CanvasProjectionNode,
} from "@soeditor/testing";

import { TableCanvasPluginExtension } from "../canvas/extension.js";
import { SET_CANVAS_TABLE_SELECTION_COMMAND } from "../canvas/selection-command.js";
import { TableExtension } from "../extension.js";
import { TableControlsPluginExtension } from "../plugins/controls/index.js";
import { resolveCurrentTableSelection } from "../editing/selection.js";
import {
  configureTableFullTestExtension,
  TableFullTestExtension,
} from "./test-extensions.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";

const TableCanvasControlsTestExtension = defineExtension({
  name: "@soeditor/table/tests/CanvasControls",
  dependencies: [TableCanvasPluginExtension, TableControlsPluginExtension],
});

const CONTROLS_TEST_VISUAL_THEME = Object.freeze({
  ...DEFAULT_TABLE_VISUAL_THEME,
  accent: "#7c3aed",
  focusRing: "rgba(124, 58, 237, 0.22)",
  selectionTint: "rgba(124, 58, 237, 0.18)",
  hoverTint: "rgba(124, 58, 237, 0.08)",
  border: "#d8b4fe",
  borderStrong: "#a855f7",
  surface: "#faf5ff",
});

const ConfiguredTableCanvasControlsTestExtension = defineExtension({
  name: "@soeditor/table/tests/ConfiguredCanvasControls",
  dependencies: [
    configExtension(TableExtension, {
      visualTheme: CONTROLS_TEST_VISUAL_THEME,
    }),
    TableCanvasControlsTestExtension,
  ],
});

describe("@soeditor/table Canvas projection", () => {
  it("omits resize projection when the Resize peer is absent", () => {
    const editor = createTestEditor(TableCanvasPluginExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createTableNodeWithDimensions(1, 1, false));
        },
        { discrete: true },
      );

      const table = projectEditorStateForTest(editor).children[0];
      expect(table?.kind).toBe("block-grid");
      if (table?.kind !== "block-grid") {
        throw new Error("expected a table block-grid");
      }
      expect("resize" in table).toBe(false);
      expect("controls" in table).toBe(false);
      expect(table.interactionStyle).toEqual({
        selectionBackgroundColor: DEFAULT_TABLE_VISUAL_THEME.selectionTint,
      });
      const fragmentation = Reflect.get(table.cells[0]!, "fragmentation") as
        object | undefined;
      expect(fragmentation).toEqual({
        breakInside: "auto",
        minimumStartUnits: 1,
        minimumEndUnits: 1,
        fragmentEdges: {
          blockStart: "paint",
          blockEnd: "paint",
        },
      });
      expect(Object.isFrozen(fragmentation)).toBe(true);
      expect(
        Object.isFrozen(Reflect.get(fragmentation!, "fragmentEdges")),
      ).toBe(true);
      if (table.interactionStyle === undefined) {
        throw new Error("expected table interaction style");
      }
      expect("resizeGuideColor" in table.interactionStyle).toBe(false);
    } finally {
      editor.dispose();
    }
  });

  it("projects optional controls from one shared theme and gates reorder by topology", () => {
    const editor = createTestEditor(ConfiguredTableCanvasControlsTestExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createTableNodeWithDimensions(1, 2, false));
        },
        { discrete: true },
      );

      let table = projectEditorStateForTest(editor).children[0];
      if (table?.kind !== "block-grid" || table.controls === undefined) {
        throw new Error("expected table block-grid controls");
      }
      expect(table.controls).toMatchObject({
        railSize: 10,
        railGap: 6,
        addButtonSize: 18,
        dragThreshold: 4,
        reorder: true,
        style: {
          railColor: CONTROLS_TEST_VISUAL_THEME.border,
          dividerColor: CONTROLS_TEST_VISUAL_THEME.borderStrong,
          hoverColor: CONTROLS_TEST_VISUAL_THEME.hoverTint,
          activeColor: CONTROLS_TEST_VISUAL_THEME.selectionTint,
          activeBorderColor: CONTROLS_TEST_VISUAL_THEME.accent,
          dropTargetColor: CONTROLS_TEST_VISUAL_THEME.accent,
          focusRingColor: CONTROLS_TEST_VISUAL_THEME.focusRing,
          buttonBackgroundColor: CONTROLS_TEST_VISUAL_THEME.surface,
          buttonBorderColor: CONTROLS_TEST_VISUAL_THEME.borderStrong,
          buttonForegroundColor: CONTROLS_TEST_VISUAL_THEME.accent,
        },
      });
      expect(Object.isFrozen(table.controls)).toBe(true);
      expect(Object.isFrozen(table.controls.style)).toBe(true);

      editor.update(
        () => {
          const nextTable = $createTableNodeWithDimensions(1, 2, false);
          const row = nextTable.getFirstChild();
          if (!$isTableRowNode(row)) {
            throw new Error("expected table row");
          }
          const spanning = row.getChildAtIndex(0);
          const covered = row.getChildAtIndex(1);
          if (!$isTableCellNode(spanning) || !$isTableCellNode(covered)) {
            throw new Error("expected table cells");
          }
          spanning.setColSpan(2);
          covered.remove();
          $getRoot().clear().append(nextTable);
        },
        { discrete: true },
      );

      table = projectEditorStateForTest(editor).children[0];
      if (table?.kind !== "block-grid" || table.controls === undefined) {
        throw new Error("expected merged table block-grid controls");
      }
      expect(table.controls.reorder).toBe(false);
    } finally {
      editor.dispose();
    }
  });

  it("projects one editable source-backed block-grid with spans and view styles", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 80,
        minimumRowHeight: 40,
        cellPadding: 6,
        minimumLineHeight: 18,
        visualTheme: {
          ...DEFAULT_TABLE_VISUAL_THEME,
          accent: "#7c3aed",
          selectionTint: "rgba(124, 58, 237, 0.27)",
          border: "#64748b",
          headerSurface: "#e2e8f0",
          stripedSurface: "#f8fafc",
        },
      }),
    );
    let tableKey = "";
    let rowKeys: readonly string[] = [];
    let cellKeys: readonly string[] = [];
    let textKeys: readonly string[] = [];
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(2, 3, {
            rows: true,
            columns: false,
          });
          tableKey = table.getKey();
          table.setColWidths([90, 110, 130]);
          table.setRowStriping(true);
          const firstRow = table.getChildAtIndex(0);
          const secondRow = table.getChildAtIndex(1);
          if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
            throw new Error("expected table rows");
          }
          firstRow.setHeight(24);
          secondRow.setHeight(56);

          const header = firstRow.getChildAtIndex(0);
          const coveredHeader = firstRow.getChildAtIndex(1);
          const finalHeader = firstRow.getChildAtIndex(2);
          const explicitCell = secondRow.getChildAtIndex(0);
          const alignedCell = secondRow.getChildAtIndex(1);
          const stripedCell = secondRow.getChildAtIndex(2);
          if (
            !$isTableCellNode(header) ||
            !$isTableCellNode(coveredHeader) ||
            !$isTableCellNode(finalHeader) ||
            !$isTableCellNode(explicitCell) ||
            !$isTableCellNode(alignedCell) ||
            !$isTableCellNode(stripedCell)
          ) {
            throw new Error("expected table cells");
          }
          const nextTextKeys = [
            setCellText(header, "Header AB"),
            setCellText(finalHeader, "Header C"),
            setCellText(explicitCell, "A"),
            setCellText(alignedCell, "B\nwrapped"),
            setCellText(stripedCell, "C"),
          ];
          header.setColSpan(2);
          coveredHeader.remove();
          explicitCell.setBackgroundColor("#fef3c7");
          alignedCell.setVerticalAlign("bottom");
          rowKeys = [firstRow.getKey(), secondRow.getKey()];
          cellKeys = [
            header.getKey(),
            finalHeader.getKey(),
            explicitCell.getKey(),
            alignedCell.getKey(),
            stripedCell.getKey(),
          ];
          textKeys = nextTextKeys;
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor);
      const table = projection.children[0];
      expect(table).toMatchObject({
        kind: "block-grid",
        key: tableKey,
        blockType: "table",
        columnWidths: [90, 110, 130],
        rowHeights: [40, 56],
        cellPadding: 6,
        lineHeight: 18,
        borderColor: "#64748b",
        interactionStyle: {
          selectionBackgroundColor: "rgba(124, 58, 237, 0.27)",
          resizeGuideColor: "#7c3aed",
        },
        rowFragmentation: [{ breakInside: "auto" }, { breakInside: "auto" }],
      });
      if (table?.kind !== "block-grid") {
        throw new Error("expected table block-grid");
      }
      expect(table.selectionCommand).toBe(SET_CANVAS_TABLE_SELECTION_COMMAND);
      expect(Object.isFrozen(table.interactionStyle)).toBe(true);
      expect(table.children.map((row) => row.key)).toEqual(rowKeys);
      expect(table.cells).toHaveLength(5);
      expect(table.cells.map((cell) => cell.key)).toEqual(cellKeys);
      expect(table.cells[0]).toMatchObject({
        key: cellKeys[0],
        row: 0,
        column: 0,
        columnSpan: 2,
        textStyle: {
          fontWeight: 600,
        },
        chromeStyle: {
          background: { kind: "solid", color: "#e2e8f0" },
        },
      });
      expect(table.cells[2]).toMatchObject({
        key: cellKeys[2],
        row: 1,
        column: 0,
        chromeStyle: { background: { kind: "solid", color: "#fef3c7" } },
      });
      expect(table.cells[3]).toMatchObject({
        key: cellKeys[3],
        row: 1,
        column: 1,
        verticalAlign: "end",
        chromeStyle: { background: { kind: "solid", color: "#f8fafc" } },
      });
      expect(findProjectionByKey(table, textKeys[0]!)).toMatchObject({
        kind: "text",
        key: textKeys[0],
        text: "Header AB",
      });
      expect(findProjectionByKey(table, textKeys[3]!)).toMatchObject({
        kind: "text",
        key: textKeys[3],
        text: "B\nwrapped",
      });
      expect(projection.capabilities).toEqual({
        editing: "editable",
        ime: "text",
        readonlyNodeTypes: [],
        imeUnsupportedNodeTypes: [],
      });
      expect(projection.readonlyNodeKeys).toEqual([]);

      const shapedStyles: Array<{
        readonly fontWeight: number | undefined;
        readonly hasBackground: boolean;
      }> = [];
      const layout = layoutEditorStateForTest(editor, {
        width: 500,
        lineHeight: 24,
        measureText: (text, style) => {
          shapedStyles.push({
            fontWeight: style.fontWeight,
            hasBackground: style.backgroundColor !== undefined,
          });
          return text.length * 8;
        },
      });
      expect(shapedStyles.some((style) => style.fontWeight === 600)).toBe(true);
      expect(shapedStyles.every((style) => !style.hasBackground)).toBe(true);
      expect(layout.blocks).toHaveLength(1);
      expect(layout.blocks[0]?.key).toBe(tableKey);
      expect(layout.blocks[0]?.grid).toMatchObject({
        width: 330,
        borderColor: "#64748b",
        interactionStyle: {
          selectionBackgroundColor: "rgba(124, 58, 237, 0.27)",
          resizeGuideColor: "#7c3aed",
        },
        rowFragmentation: [{ breakInside: "auto" }, { breakInside: "auto" }],
      });
      expect(layout.blocks[0]?.lines).toHaveLength(0);
      expect(layout.blocks[0]?.grid?.cells).toHaveLength(5);
      expect(layout.blocks[0]?.grid?.cells[3]?.blocks[0]).toMatchObject({
        text: "B\nwrapped",
        textNodeKeys: [textKeys[3]],
      });
    } finally {
      editor.dispose();
    }
  });

  it("uses one visual theme for ordinary Canvas cell surface and text", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        visualTheme: {
          ...DEFAULT_TABLE_VISUAL_THEME,
          surface: "#fffbeb",
          foreground: "#78350f",
        },
      }),
    );
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createTableNodeWithDimensions(1, 1, false));
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor).children[0];
      expect(projection).toMatchObject({
        kind: "block-grid",
        cells: [
          {
            textStyle: { color: "#78350f" },
            chromeStyle: { background: { kind: "solid", color: "#fffbeb" } },
          },
        ],
      });
    } finally {
      editor.dispose();
    }
  });

  it("uses configured default widths while retaining exact child text sources", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 77,
      }),
    );
    let longTextKey = "";
    let cellKeys: readonly string[] = [];
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 2, false);
          const row = table.getFirstChild();
          if (!$isTableRowNode(row)) {
            throw new Error("expected row");
          }
          const first = row.getChildAtIndex(0);
          const second = row.getChildAtIndex(1);
          if (!$isTableCellNode(first) || !$isTableCellNode(second)) {
            throw new Error("expected cells");
          }
          longTextKey = setCellText(first, `${"😀".repeat(600)}\nline`);
          setCellText(second, "tail");
          cellKeys = [first.getKey(), second.getKey()];
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const table = projectEditorStateForTest(editor).children[0];
      if (table?.kind !== "block-grid") {
        throw new Error("expected table block-grid");
      }
      expect(table.columnWidths).toEqual([77, 77]);
      expect(table.cells.map((cell) => cell.key)).toEqual(cellKeys);
      expect("fallbackText" in table).toBe(false);
      expect(findProjectionByKey(table, longTextKey)).toMatchObject({
        kind: "text",
        text: `${"😀".repeat(600)}\nline`,
      });
    } finally {
      editor.dispose();
    }
  });

  it("uses the host flow gap only between direct cell blocks", () => {
    const editor = createTestEditor(TableFullTestExtension);
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 1, false);
          const row = table.getFirstChild();
          if (!$isTableRowNode(row)) {
            throw new Error("expected table row");
          }
          const cell = row.getFirstChild();
          if (!$isTableCellNode(cell)) {
            throw new Error("expected table cell");
          }
          cell
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("first")),
              $createParagraphNode().append($createTextNode("second")),
            );
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      const table = layoutEditorStateForTest(editor, {
        width: 160,
        padding: 0,
        lineHeight: 20,
        blockGap: 9,
        measureText: (text) => text.length * 8,
      }).blocks[0];
      const cell = table?.grid?.cells[0];
      const [first, second] = cell?.blocks ?? [];

      expect(cell?.blocks).toHaveLength(2);
      if (cell === undefined || first === undefined || second === undefined) {
        throw new Error("expected two laid-out cell blocks");
      }
      expect(
        second.box.marginBox.y -
          (first.box.marginBox.y + first.box.marginBox.height),
      ).toBe(9);
      expect(
        cell.rect.y +
          cell.rect.height -
          (second.box.marginBox.y + second.box.marginBox.height),
      ).toBe(8);
    } finally {
      editor.dispose();
    }
  });

  it("composes nested grid intrinsic height with one padding and sibling-gap layer", () => {
    const editor = createTestEditor(
      configureTableFullTestExtension({
        defaultColumnWidth: 120,
        minimumRowHeight: 40,
        cellPadding: 8,
        minimumLineHeight: 20,
      }),
    );
    try {
      editor.update(
        () => {
          const outer = $createTableNodeWithDimensions(1, 1, false);
          const outerRow = outer.getFirstChild();
          const outerCell = $isTableRowNode(outerRow)
            ? outerRow.getFirstChild()
            : null;
          if (!$isTableCellNode(outerCell)) {
            throw new Error("expected outer table cell");
          }
          outerCell
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("host")),
              $createTableNodeWithDimensions(2, 1, false),
            );
          $getRoot().clear().append(outer);
        },
        { discrete: true },
      );

      const outer = layoutEditorStateForTest(editor, {
        width: 120,
        padding: 0,
        lineHeight: 20,
        blockGap: 9,
        measureText: (text) => text.length * 8,
      }).blocks[0];
      const outerCell = outer?.grid?.cells[0];
      const hostParagraph = outerCell?.blocks[0];
      const nestedTable = outerCell?.blocks[1];
      if (
        outer === undefined ||
        outerCell === undefined ||
        hostParagraph === undefined ||
        nestedTable?.grid === undefined
      ) {
        throw new Error("expected nested table layout");
      }

      // Inner rows are 2 × 40. The outer row is exactly:
      // 8 top padding + 20 paragraph + 9 sibling gap + 80 nested grid + 8
      // bottom padding. No DOM-wrapper surrogate or duplicated cell padding
      // is present in the Canvas intrinsic tree.
      expect(nestedTable.grid.rowOffsets).toEqual([0, 40, 80]);
      expect(nestedTable.box.marginBox.height).toBe(80);
      expect(
        nestedTable.box.marginBox.y - (hostParagraph.box.marginBox.y + 20),
      ).toBe(9);
      expect(hostParagraph.box.marginBox.y - outerCell.rect.y).toBe(8);
      expect(outerCell.rect.height).toBe(125);
      expect(outer.grid?.rowOffsets).toEqual([0, 125]);
      expect(outer.box.marginBox.height).toBe(125);
    } finally {
      editor.dispose();
    }
  });

  it("keeps an empty cell source-backed instead of fabricating an atom", () => {
    const editor = createTestEditor(TableFullTestExtension);
    let cellKey = "";
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 1, false);
          const row = table.getFirstChild();
          if (!$isTableRowNode(row)) {
            throw new Error("expected row");
          }
          const cell = row.getFirstChild();
          if (!$isTableCellNode(cell)) {
            throw new Error("expected cell");
          }
          cellKey = cell.getKey();
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );
      const table = projectEditorStateForTest(editor).children[0];
      if (table?.kind !== "block-grid") {
        throw new Error("expected table block-grid");
      }
      expect(table.cells).toEqual([
        expect.objectContaining({ key: cellKey, row: 0, column: 0 }),
      ]);
      expect(findProjectionByKey(table, cellKey)).toMatchObject({
        kind: "block-container",
        key: cellKey,
      });
    } finally {
      editor.dispose();
    }
  });

  it("converts a Canvas grid hit into the official TableSelection, also when readonly", () => {
    const editor = createTestEditor(TableFullTestExtension);
    let tableKey = "";
    let anchorCellKey = "";
    let focusCellKey = "";
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 2, false);
          const row = table.getFirstChild();
          if (!$isTableRowNode(row)) throw new Error("expected row");
          const anchor = row.getChildAtIndex(0);
          const focus = row.getChildAtIndex(1);
          if (!$isTableCellNode(anchor) || !$isTableCellNode(focus)) {
            throw new Error("expected cells");
          }
          tableKey = table.getKey();
          anchorCellKey = anchor.getKey();
          focusCellKey = focus.getKey();
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );

      expect(
        dispatchGridSelection(editor, {
          gridKey: tableKey,
          anchorCellKey,
          focusCellKey,
        }),
      ).toBe(true);
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isTableSelection(selection)).toBe(true);
        if (!$isTableSelection(selection)) {
          throw new Error("expected TableSelection");
        }
        expect(selection.tableKey).toBe(tableKey);
        expect(selection.anchor.key).toBe(anchorCellKey);
        expect(selection.focus.key).toBe(focusCellKey);
        expect(resolveCurrentTableSelection()?.rectangle).toMatchObject({
          minColumn: 0,
          minRow: 0,
          maxColumn: 1,
          maxRow: 0,
        });
      });

      editor.setEditable(false);
      expect(
        dispatchGridSelection(editor, {
          gridKey: tableKey,
          anchorCellKey: focusCellKey,
          focusCellKey: anchorCellKey,
        }),
      ).toBe(true);
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isTableSelection(selection)).toBe(true);
        if (!$isTableSelection(selection)) {
          throw new Error("expected readonly TableSelection");
        }
        expect(selection.tableKey).toBe(tableKey);
        expect(selection.anchor.key).toBe(focusCellKey);
        expect(selection.focus.key).toBe(anchorCellKey);
      });
    } finally {
      editor.dispose();
    }
  });

  it("fails closed for invalid stored column geometry", () => {
    const editor = createTestEditor(TableFullTestExtension);
    try {
      editor.update(
        () => {
          const table = $createTableNodeWithDimensions(1, 2, false);
          table.setColWidths([23, 100]);
          $getRoot().clear().append(table);
        },
        { discrete: true },
      );
      expect(() => projectEditorStateForTest(editor)).toThrow(
        /column width 0 must be finite and at least minimumAutoColumnWidth \(24\)/u,
      );
    } finally {
      editor.dispose();
    }
  });
});

function setCellText(
  cell: import("@lexical/table").TableCellNode,
  text: string,
): string {
  const textNode = cell.getFirstDescendant();
  if (!$isTextNode(textNode)) {
    throw new Error("expected initial cell TextNode");
  }
  textNode.setTextContent(text);
  return textNode.getKey();
}

function findProjectionByKey(
  projection: CanvasProjectionNode,
  key: string,
): CanvasProjectionNode | undefined {
  if (projection.key === key) {
    return projection;
  }
  if (
    projection.kind === "inline" ||
    projection.kind === "block" ||
    projection.kind === "block-container" ||
    projection.kind === "block-grid"
  ) {
    for (const child of projection.children) {
      const found = findProjectionByKey(child, key);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

function dispatchGridSelection(
  editor: LexicalEditor,
  payload: CanvasBlockGridSelectionPayload,
): boolean {
  let handled = false;
  editor.update(
    () => {
      handled = editor.dispatchCommand(
        SET_CANVAS_TABLE_SELECTION_COMMAND,
        payload,
      );
    },
    { discrete: true },
  );
  return handled;
}
