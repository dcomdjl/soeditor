import {
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  INSERT_TABLE_COMMAND,
  TableCellNode,
  TableNode,
  TableRowNode,
} from "@lexical/table";
import {
  buildEditorFromExtensions,
  configExtension,
  defineExtension,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

import {
  createTestEditor,
  getCanvasNodeAdapterForTest,
} from "@soeditor/testing";

import { TableCanvasPluginExtension } from "../canvas/extension.js";
import {
  createTableDomTheme,
  SOEDITOR_TABLE_DOM_CLASS_NAMES,
} from "../presentation/dom/theme.js";
import { normalizeTableConfig } from "../config/normalize.js";
import { TableExtension } from "../extension.js";
import * as publicApi from "../index.js";

const PUBLIC_RUNTIME_EXPORTS = [
  "$getTableRowProperties",
  "$getTableBorder",
  "$getTableCellBorder",
  "$setTableRowProperties",
  "$setTableBorder",
  "$setTableCellBorder",
  "$setTableRowsProperties",
  "$setTableRowVisibleByName",
  "$getTableRowBreakInside",
  "$setTableRowBreakInside",
  "DEFAULT_TABLE_VISUAL_THEME",
  "MAX_TABLE_BORDER_WIDTH",
  "TableExtension",
] as const;

describe("@soeditor/table", () => {
  it("keeps the base runtime independent from opt-in Canvas adapters", () => {
    const editor = createTestEditor(TableExtension);
    expect(editor.hasNodes([TableNode, TableRowNode, TableCellNode])).toBe(
      true,
    );
    expect(getCanvasNodeAdapterForTest(editor, TableNode)).toBeUndefined();
    expect(getCanvasNodeAdapterForTest(editor, TableRowNode)).toBeUndefined();
    expect(getCanvasNodeAdapterForTest(editor, TableCellNode)).toBeUndefined();

    const canvasEditor = createTestEditor(TableCanvasPluginExtension);
    expect(getCanvasNodeAdapterForTest(canvasEditor, TableNode)?.id).toBe(
      "@soeditor/table/TableNode",
    );
    expect(getCanvasNodeAdapterForTest(canvasEditor, TableRowNode)?.id).toBe(
      "@soeditor/table/TableRowNode",
    );
    expect(getCanvasNodeAdapterForTest(canvasEditor, TableCellNode)?.id).toBe(
      "@soeditor/table/TableCellNode",
    );

    const theme = createTableDomTheme();
    expect(theme.table).toBe(SOEDITOR_TABLE_DOM_CLASS_NAMES.table);
    expect(theme.tableCellHeader).toBe(
      SOEDITOR_TABLE_DOM_CLASS_NAMES.cellHeader,
    );
    expect(theme.tableScrollableWrapper).toBe(
      SOEDITOR_TABLE_DOM_CLASS_NAMES.scrollableWrapper,
    );
    expect(Object.keys(publicApi).sort()).toEqual(
      [...PUBLIC_RUNTIME_EXPORTS].sort(),
    );

    canvasEditor.dispose();
    editor.dispose();
    expect(() => getCanvasNodeAdapterForTest(editor, TableNode)).toThrow(
      /not configured with CanvasSurfaceExtension/i,
    );
  });

  it("remains a standard Lexical table extension without the Canvas peer", () => {
    const RootExtension = defineExtension({
      name: "@soeditor/table/TestRoot",
      dependencies: [TableExtension],
    });
    const editor = buildEditorFromExtensions(RootExtension);
    try {
      expect(editor.hasNodes([TableNode, TableRowNode, TableCellNode])).toBe(
        true,
      );
    } finally {
      editor.dispose();
    }
  });

  it("uses the official insert command and preserves official JSON", () => {
    const editor = createTestEditor(TableExtension);
    const restored = createTestEditor(TableExtension);
    try {
      let handled = false;
      editor.update(
        () => {
          const paragraph = $createParagraphNode().append(
            $createTextNode("before"),
          );
          $getRoot().clear().append(paragraph);
          paragraph.selectEnd();
          handled = editor.dispatchCommand(INSERT_TABLE_COMMAND, {
            rows: "2",
            columns: "3",
            includeHeaders: { rows: true, columns: false },
          });
        },
        { discrete: true },
      );
      expect(handled).toBe(true);

      const serialized = editor.getEditorState().toJSON();
      expect(serialized.root.children).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: "table",
            version: 1,
            children: expect.arrayContaining([
              expect.objectContaining({
                type: "tablerow",
                children: expect.arrayContaining([
                  expect.objectContaining({
                    type: "tablecell",
                    headerState: 1,
                  }),
                ]),
              }),
            ]),
          }),
        ]),
      );

      restored.setEditorState(restored.parseEditorState(serialized));
      expect(restored.getEditorState().toJSON({ editor: restored })).toEqual(
        serialized,
      );
      restored.getEditorState().read(() => {
        const table = $getRoot()
          .getChildren()
          .find((node) => $isTableNode(node));
        expect($isTableNode(table)).toBe(true);
        if (!$isTableNode(table)) {
          throw new Error("expected restored table");
        }
        expect(table.getChildrenSize()).toBe(2);
        const row = table.getFirstChild();
        expect($isTableRowNode(row)).toBe(true);
        if (!$isTableRowNode(row)) {
          throw new Error("expected restored row");
        }
        expect(row.getChildrenSize()).toBe(3);
        expect(row.getChildren().every($isTableCellNode)).toBe(true);
      });
    } finally {
      restored.dispose();
      editor.dispose();
    }
  });

  it("rejects invalid Canvas view configuration at editor construction", () => {
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          defaultColumnWidth: 0,
        }),
      ),
    ).toThrow(/defaultColumnWidth must be positive and finite/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          columnSizing: "fluid" as "auto",
        }),
      ),
    ).toThrow(/columnSizing must be auto or fixed/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          minimumAutoColumnWidth: 0,
        }),
      ),
    ).toThrow(/minimumAutoColumnWidth must be positive and finite/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          defaultColumnWidth: 80,
          minimumAutoColumnWidth: 81,
        }),
      ),
    ).toThrow(/minimumAutoColumnWidth must be less than or equal/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          minimumColumnWidth: 0,
        }),
      ),
    ).toThrow(/minimumColumnWidth must be positive and finite/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          minimumAutoColumnWidth: 41,
          minimumColumnWidth: 40,
        }),
      ),
    ).toThrow(/minimumAutoColumnWidth must be less than or equal/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          defaultColumnWidth: 39,
          minimumColumnWidth: 40,
        }),
      ),
    ).toThrow(/defaultColumnWidth must be greater than or equal/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          minimumLineHeight: 0,
        }),
      ),
    ).toThrow(/minimumLineHeight must be positive and finite/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          headerFontWeight: 1001,
        }),
      ),
    ).toThrow(/headerFontWeight must be finite and between 1 and 1000/u);
    expect(() =>
      createTestEditor(
        configExtension(TableExtension, {
          repeatedHeaderRows: "repeat-all" as "repeat-leading",
        }),
      ),
    ).toThrow(/repeatedHeaderRows must be none or repeat-leading/u);
  });

  it("normalizes one immutable DOM/Canvas presentation snapshot", () => {
    const baseline = normalizeTableConfig({
      defaultColumnWidth: 120,
      minimumColumnWidth: 40,
      minimumRowHeight: 40,
      cellPadding: 8,
      minimumLineHeight: 22,
      visualTheme: publicApi.DEFAULT_TABLE_VISUAL_THEME,
    });
    const current = normalizeTableConfig({
      defaultColumnWidth: 120,
      minimumColumnWidth: 40,
      minimumRowHeight: 40,
      cellPadding: 8,
      minimumLineHeight: 24,
      headerFontWeight: 650,
      repeatedHeaderRows: "repeat-leading",
      visualTheme: publicApi.DEFAULT_TABLE_VISUAL_THEME,
    });

    expect(baseline.layout.minimumLineHeight).toBe(22);
    expect(baseline.layout.columnSizing).toBe("auto");
    expect(baseline.layout.minimumAutoColumnWidth).toBe(24);
    expect(baseline.presentation.headerFontWeight).toBe(600);
    expect(baseline.fragmentation.repeatedHeaderRows).toBe("none");
    expect(current.layout.minimumLineHeight).toBe(24);
    expect(current.presentation.headerFontWeight).toBe(650);
    expect(current.fragmentation.repeatedHeaderRows).toBe("repeat-leading");
    expect(Object.isFrozen(current)).toBe(true);
    expect(Object.isFrozen(current.layout)).toBe(true);
    expect(Object.isFrozen(current.presentation)).toBe(true);
    expect(Object.isFrozen(current.fragmentation)).toBe(true);

    const editor = createTestEditor(
      configExtension(TableExtension, {
        minimumLineHeight: 24,
        headerFontWeight: 650,
      }),
    );
    try {
      const output = getExtensionDependencyFromEditor(
        editor,
        TableExtension,
      ).output;
      expect(output).toMatchObject({
        layout: {
          columnSizing: "auto",
          minimumAutoColumnWidth: 24,
          minimumLineHeight: 24,
        },
        presentation: { headerFontWeight: 650 },
      });
      expect(Object.isFrozen(output)).toBe(true);
      expect(Object.isFrozen(output.presentation)).toBe(true);
      expect(Object.isFrozen(output.presentation.grid)).toBe(true);
      expect(Object.isFrozen(output.presentation.cell)).toBe(true);
      expect(Object.isFrozen(output.presentation.interaction)).toBe(true);
    } finally {
      editor.dispose();
    }
  });
});
