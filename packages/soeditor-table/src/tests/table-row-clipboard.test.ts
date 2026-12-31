// @vitest-environment happy-dom
import { signal } from "@lexical/extension";
import {
  $createTableNodeWithDimensions,
  $createTableSelectionFrom,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";
import { createTestEditor } from "@soeditor/testing";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  $setSelection,
  COPY_COMMAND,
  CUT_COMMAND,
  PASTE_COMMAND,
  type LexicalEditor,
} from "lexical";
import { describe, expect, it } from "vitest";

import {
  $getTableRowProperties,
  $setTableRowProperties,
} from "../document/row-properties.js";
import { resolveCurrentTableSelection } from "../editing/selection.js";
import { encodeTableClipboardHtml } from "../clipboard/html-codec.js";
import { CLEAR_TABLE_CELL_CONTENTS_COMMAND } from "../editing/table-actions.js";
import {
  DELETE_TABLE_ROW_COMMAND,
  DELETE_TABLE_COLUMN_COMMAND,
} from "../editing/commands.js";
import { createTableClipboardSnapshot } from "../clipboard/selection-export.js";
import { configureTableFullTestExtension } from "./test-extensions.js";
import {
  $getTableBorder,
  $getTableCellBorder,
  $setTableBorder,
  $setTableCellBorder,
} from "../document/border-style.js";

function fixture(showHiddenRows = false) {
  const editor = createTestEditor(
    configureTableFullTestExtension({ showHiddenRows: signal(showHiddenRows) }),
  );
  let tableKey = "";
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(3, 1, false);
      const cells = [];
      for (const [index, row] of table.getChildren().entries()) {
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        $setTableRowProperties(row, {
          name: index === 1 ? 'hidden "name"&' : "",
          visible: index !== 1,
        });
        const cell = row.getFirstChildOrThrow();
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cell
          .clear()
          .append(
            $createParagraphNode().append(
              $createTextNode(["before", "concealed", "after"][index]!),
            ),
          );
        cells.push(cell);
      }
      $getRoot().clear().append(table);
      tableKey = table.getKey();
      $setSelection($createTableSelectionFrom(table, cells[0]!, cells[2]!));
    },
    { discrete: true },
  );
  return { editor, tableKey };
}

function copy(editor: LexicalEditor, cut = false): DataTransfer {
  const transfer = new DataTransfer();
  const event = new ClipboardEvent(cut ? "cut" : "copy", {
    clipboardData: transfer,
    cancelable: true,
  });
  editor.update(
    () => {
      expect(
        editor.dispatchCommand(cut ? CUT_COMMAND : COPY_COMMAND, event),
      ).toBe(true);
    },
    { discrete: true },
  );
  expect(event.defaultPrevented).toBe(true);
  return transfer;
}

function paste(editor: LexicalEditor, mime: string, data: string): void {
  const transfer = new DataTransfer();
  transfer.setData(mime, data);
  editor.update(
    () => {
      $getRoot().clear().append($createParagraphNode());
      $getRoot().selectEnd();
      expect(
        editor.dispatchCommand(
          PASTE_COMMAND,
          new ClipboardEvent("paste", {
            clipboardData: transfer,
            cancelable: true,
          }),
        ),
      ).toBe(true);
    },
    { discrete: true },
  );
}

describe("table row clipboard visibility", () => {
  for (const showHiddenRows of [false, true]) {
    it(`clears row contents according to showHiddenRows=${showHiddenRows}`, () => {
      const { editor, tableKey } = fixture(showHiddenRows);
      try {
        editor.update(
          () => {
            expect(
              editor.dispatchCommand(CLEAR_TABLE_CELL_CONTENTS_COMMAND, {
                tableKey,
              }),
            ).toBe(true);
          },
          { discrete: true },
        );
        editor.getEditorState().read(() => {
          const table = $getNodeByKey(tableKey);
          if (!$isTableNode(table)) throw new Error("Expected table");
          expect(
            table.getChildren().map((row) => row.getTextContent()),
          ).toEqual(["", showHiddenRows ? "" : "concealed", ""]);
        });
      } finally {
        editor.dispose();
      }
    });

    for (const command of [
      DELETE_TABLE_ROW_COMMAND,
      DELETE_TABLE_COLUMN_COMMAND,
    ]) {
      it(`guards structural deletion of hidden rows with showHiddenRows=${showHiddenRows} (${command.type})`, () => {
        const { editor, tableKey } = fixture(showHiddenRows);
        try {
          const before = JSON.stringify(editor.getEditorState().toJSON());
          editor.update(
            () => {
              expect(editor.dispatchCommand(command, { tableKey })).toBe(
                showHiddenRows,
              );
            },
            { discrete: true },
          );
          if (!showHiddenRows)
            expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
              before,
            );
          else
            editor
              .getEditorState()
              .read(() => expect($getNodeByKey(tableKey)).toBeNull());
        } finally {
          editor.dispose();
        }
      });
    }
  }

  for (const showHiddenRows of [false, true]) {
    it(`preserves hidden rows in JSON/HTML and excludes them from TSV with showHiddenRows=${showHiddenRows}`, () => {
      const { editor } = fixture(showHiddenRows);
      try {
        const transfer = copy(editor);
        expect(transfer.getData("text/plain")).toBe("before\nafter\n");
        const json = transfer.getData("application/x-lexical-editor");
        expect(json).toContain("concealed");
        expect(json).toContain('"visible":false');
        expect(json).toContain("soeditorTableRowProperties");
        const html = new DOMParser().parseFromString(
          transfer.getData("text/html"),
          "text/html",
        );
        const rows = html.querySelectorAll("tr");
        expect(rows).toHaveLength(3);
        expect(rows[1]!.getAttribute("data-soeditor-table-row-visible")).toBe(
          "false",
        );
        expect(rows[1]!.textContent).toContain("concealed");
      } finally {
        editor.dispose();
      }
    });
  }

  for (const mime of ["application/x-lexical-editor", "text/html"]) {
    it(`round trips row metadata and hidden content through ${mime}`, () => {
      const source = fixture();
      const target = createTestEditor(configureTableFullTestExtension({}));
      try {
        const transfer = copy(source.editor);
        paste(target, mime, transfer.getData(mime));
        target.getEditorState().read(() => {
          const table = $getRoot().getChildren().find($isTableNode);
          expect(table).toBeDefined();
          const row = table!.getChildren()[1];
          if (!$isTableRowNode(row)) throw new Error("Expected imported row");
          expect($getTableRowProperties(row)).toEqual({
            name: 'hidden "name"&',
            visible: false,
          });
          expect(row.getTextContent()).toContain("concealed");
        });
      } finally {
        target.dispose();
        source.editor.dispose();
      }
    });
  }

  it("encodes safe row attributes and display:none in the DOM-independent HTML fallback", () => {
    const source = fixture();
    const target = createTestEditor(configureTableFullTestExtension({}));
    try {
      source.editor.update(
        () => {
          const table = $getNodeByKey(source.tableKey);
          if (!$isTableNode(table)) throw new Error("Expected table");
          $setTableBorder(table, { color: "#112233", width: 2 });
          const row = table.getFirstChild();
          const cell = $isTableRowNode(row) ? row.getFirstChild() : null;
          if (!$isTableCellNode(cell)) throw new Error("Expected cell");
          $setTableCellBorder(cell, { color: "#abcdef", width: 3 });
        },
        { discrete: true },
      );
      const html = source.editor.getEditorState().read(() => {
        const context = resolveCurrentTableSelection();
        if (context === null) throw new Error("Expected selection");
        const snapshot = createTableClipboardSnapshot(context);
        // Happy DOM leaves &lt; encoded in attributes; check that token at
        // the codec boundary and use quotes/& for the parser round trip.
        expect(
          encodeTableClipboardHtml({
            ...snapshot,
            rowProperties: snapshot.rowProperties.map((properties) => ({
              ...properties,
              name: '<script>"&',
            })),
          }),
        ).toContain('data-soeditor-table-row-name="&lt;script&gt;&quot;&amp;"');
        return encodeTableClipboardHtml(snapshot);
      });
      expect(html).toContain(
        'data-soeditor-table-row-name="hidden &quot;name&quot;&amp;"',
      );
      expect(html).toContain('style="display:none"');
      expect(html).toContain('data-soeditor-table-border-color="#112233"');
      expect(html).toContain('data-soeditor-table-border-color="#abcdef"');
      paste(target, "text/html", html);
      target.getEditorState().read(() => {
        const table = $getRoot().getChildren().find($isTableNode)!;
        const row = table.getChildren()[1];
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        expect($getTableRowProperties(row)).toEqual({
          name: 'hidden "name"&',
          visible: false,
        });
        expect(row.getTextContent()).toContain("concealed");
        expect($getTableBorder(table)).toEqual({ color: "#112233", width: 2 });
        const firstRow = table.getFirstChild();
        const firstCell = $isTableRowNode(firstRow)
          ? firstRow.getFirstChild()
          : null;
        if (!$isTableCellNode(firstCell)) throw new Error("Expected cell");
        expect($getTableCellBorder(firstCell)).toEqual({
          color: "#abcdef",
          width: 3,
        });
      });
    } finally {
      target.dispose();
      source.editor.dispose();
    }
  });

  it("cuts visible cell content while retaining hidden rows and their body", () => {
    const { editor, tableKey } = fixture();
    try {
      const transfer = copy(editor, true);
      expect(transfer.getData("text/plain")).toBe("before\nafter\n");
      editor.getEditorState().read(() => {
        const table = $getNodeByKey(tableKey);
        if (!$isTableNode(table)) throw new Error("Expected retained table");
        expect(table.getChildren().map((row) => row.getTextContent())).toEqual([
          "",
          "concealed",
          "",
        ]);
      });
    } finally {
      editor.dispose();
    }
  });

  it("permits the authoring view to cut the whole shown table", () => {
    const { editor, tableKey } = fixture(true);
    try {
      copy(editor, true);
      editor.getEditorState().read(() => {
        expect($getNodeByKey(tableKey)).toBeNull();
        expect($isElementNode($getRoot().getFirstChild())).toBe(true);
      });
    } finally {
      editor.dispose();
    }
  });

  it("rejects duplicate names when JSON is pasted into the same editor", () => {
    const { editor } = fixture();
    try {
      const transfer = new DataTransfer();
      transfer.setData(
        "application/x-lexical-editor",
        copy(editor).getData("application/x-lexical-editor"),
      );
      editor.update(
        () => {
          const paragraph = $createParagraphNode();
          $getRoot().append(paragraph);
          paragraph.select();
        },
        { discrete: true },
      );
      const before = JSON.stringify(editor.getEditorState().toJSON());
      expect(() =>
        editor.update(
          () => {
            editor.dispatchCommand(
              PASTE_COMMAND,
              new ClipboardEvent("paste", {
                clipboardData: transfer,
                cancelable: true,
              }),
            );
          },
          { discrete: true },
        ),
      ).toThrow("unique");
      expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
    } finally {
      editor.dispose();
    }
  });
});
