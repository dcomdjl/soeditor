// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableRowNode,
  type TableNode,
} from "@lexical/table";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  createTestEditor,
  layoutEditorStateForTest,
  projectEditorStateForTest,
} from "@soeditor/testing";
import { signal, type Signal } from "@lexical/extension";
import {
  $getRoot,
  configExtension,
  defineExtension,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { TableCanvasPluginExtension } from "../canvas/extension.js";
import { $setTableRowProperties } from "../document/row-properties.js";
import { TableExtension } from "../extension.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
  document.body.replaceChildren();
});

function fixture(shown: Signal<boolean>) {
  const editor = createTestEditor(
    defineExtension({
      name: "@soeditor/table/tests/Refresh",
      dependencies: [
        configExtension(TableExtension, {
          columnSizing: "fixed",
          defaultColumnWidth: 80,
          minimumColumnWidth: 40,
          minimumRowHeight: 40,
          cellPadding: 8,
          visualTheme: DEFAULT_TABLE_VISUAL_THEME,
          showHiddenRows: shown,
        }),
        TableCanvasPluginExtension,
      ],
    }),
  );
  cleanups.push(() => editor.dispose());
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(3, 2, false);
      $getRoot().clear().append(table);
      const hidden = table.getChildAtIndex(1);
      if (!$isTableRowNode(hidden)) throw new Error("Expected row");
      $setTableRowProperties(hidden, { name: "", visible: false });
    },
    { discrete: true },
  );
  return editor;
}

const hiddenRowCellEdges = (editor: LexicalEditor) =>
  editor.getEditorState().read(() => {
    const table = $getRoot().getFirstChildOrThrow() as TableNode;
    const hidden = table.getChildAtIndex(1) as TableNode;
    return (
      editor
        .getElementByKey(hidden.getFirstChildOrThrow().getKey())
        ?.style.getPropertyValue("--soeditor-table-cell-edges") ?? null
    );
  });

describe("Table presentation refresh", () => {
  it("re-derives DOM and Canvas presentation in one update when the host gate signal changes", async () => {
    const shown = signal(false);
    const editor = fixture(shown);
    const root = document.createElement("div");
    document.body.append(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(async () => {
      surface.dispose();
      await surface.closed;
    });
    await surface.ready;
    const before = JSON.stringify(editor.getEditorState().toJSON());
    expect(hiddenRowCellEdges(editor)).toBe("");
    expect(projectEditorStateForTest(editor).children[0]).toMatchObject({
      kind: "block-grid",
      rowHeights: [40, 40],
    });

    let dirtyTables = 0;
    let updates = 0;
    const removeListener = editor.registerUpdateListener(
      ({ dirtyElements }) => {
        updates++;
        dirtyTables = [...dirtyElements.keys()].length;
      },
    );
    // The Extension owns invalidation: setting the gate is the whole host API.
    shown.value = true;
    removeListener();

    expect(updates).toBe(1);
    expect(dirtyTables).toBeGreaterThan(0);
    expect(root.hasAttribute("data-soeditor-table-show-hidden-rows")).toBe(
      true,
    );
    expect(hiddenRowCellEdges(editor)).toContain(
      DEFAULT_TABLE_VISUAL_THEME.hiddenRow,
    );
    const grid = projectEditorStateForTest(editor).children[0];
    if (grid?.kind !== "block-grid") throw new Error("Expected grid");
    expect(grid.rowHeights).toEqual([40, 40, 40]);
    expect(grid.cells[2]?.chromeStyle?.collapsedBorderColor).toBe(
      DEFAULT_TABLE_VISUAL_THEME.hiddenRow,
    );
    expect(grid.cells[2]?.textStyle?.color).toBe(
      DEFAULT_TABLE_VISUAL_THEME.mutedForeground,
    );
    // Presentation only: no document change and no undo entry content.
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
  });
});

describe("Table inline alignment", () => {
  const alignedOffset = (format: "" | "center" | "right", width: number) => {
    const editor = fixture(signal(true));
    editor.update(
      () => ($getRoot().getFirstChildOrThrow() as TableNode).setFormat(format),
      { discrete: true },
    );
    const grid = layoutEditorStateForTest(editor, { width, padding: 0 })
      .blocks[0]!.grid!;
    return grid.cells[0]!.rect.x;
  };

  it("places a narrower grid at start, center or end and starts an overflowing one", () => {
    expect(alignedOffset("", 400)).toBe(0);
    expect(alignedOffset("center", 400)).toBe(120);
    expect(alignedOffset("right", 400)).toBe(240);
    expect(alignedOffset("right", 100)).toBe(0);
  });
});
