import { signal, type ReadonlySignal } from "@lexical/extension";
import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
  $isTableSelection,
  TableCellHeaderStates,
  type TableNode,
  type TableRowNode,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  configExtension,
  type LexicalCommand,
} from "lexical";
import { describe, expect, it } from "vitest";
import {
  createCanvasFlowArtifactForTest,
  createTestEditor,
  layoutEditorStateForTest,
  projectEditorStateForTest,
  fragmentCanvasLinearFlow,
} from "@soeditor/testing";

import { TableExtension } from "../extension.js";
import { TableFullTestExtension } from "./test-extensions.js";
import { TableControlsPluginExtension } from "../plugins/controls/index.js";
import { $setTableRowsProperties } from "../document/row-properties.js";
import { createTablePresentationSnapshot } from "../document/table-presentation-snapshot.js";
import { createTableStructureSnapshot } from "../document/table-structure-snapshot.js";
import { $readTableTopology } from "../document/live-table-topology.js";
import { SET_CANVAS_TABLE_SELECTION_COMMAND } from "../canvas/selection-command.js";
import { RESIZE_CANVAS_TABLE_GRID_COMMAND } from "../canvas/resize-command.js";
import { TABLE_CONTROLS_ACTION_COMMAND } from "../interaction/controls/commands.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";
import { fragmentGrid, fragmentHeights } from "./table-fragmentation-scene.js";

function fixture(options: {
  hidden: readonly number[];
  rows?: number;
  showHiddenRows?: ReadonlySignal<boolean>;
  headerRows?: number;
}) {
  const editor = createTestEditor(
    configExtension(TableExtension, {
      defaultColumnWidth: 80,
      minimumRowHeight: 40,
      cellPadding: 0,
      minimumLineHeight: 20,
      repeatedHeaderRows: "repeat-leading",
      showHiddenRows: options.showHiddenRows ?? signal(false),
    }),
    TableFullTestExtension,
    TableControlsPluginExtension,
  );
  let tableKey = "";
  let rowKeys: string[] = [];
  let cellKeys: string[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(options.rows ?? 4, 1, false);
      $getRoot().clear().append(table);
      tableKey = table.getKey();
      const rows = table.getChildren();
      if (!rows.every($isTableRowNode)) throw new Error("Expected rows");
      rowKeys = rows.map((row) => row.getKey());
      cellKeys = rows.map((row, index) => {
        const cell = row.getFirstChild();
        if (!$isTableCellNode(cell)) throw new Error("Expected cell");
        cell
          .clear()
          .append(
            $createParagraphNode().append($createTextNode(`row-${index}`)),
          );
        if (index < (options.headerRows ?? 0))
          cell.setHeaderStyles(TableCellHeaderStates.ROW);
        return cell.getKey();
      });
      $setTableRowsProperties(
        rows.map((row, index) => ({
          row,
          properties: { name: "", visible: !options.hidden.includes(index) },
        })),
      );
    },
    { discrete: true },
  );
  return { editor, tableKey, rowKeys, cellKeys };
}

function layout(editor: ReturnType<typeof createTestEditor>) {
  return layoutEditorStateForTest(editor, {
    width: 80,
    padding: 0,
    lineHeight: 20,
    measureText: (text) => text.length * 8,
  });
}

function dispatch<T>(
  editor: ReturnType<typeof createTestEditor>,
  command: LexicalCommand<T>,
  payload: T,
): boolean {
  let handled = false;
  editor.update(
    () => {
      handled = editor.dispatchCommand(command, payload);
    },
    { discrete: true },
  );
  return handled;
}

function row(key: string): TableRowNode {
  const result = $getNodeByKey(key);
  if (!$isTableRowNode(result)) throw new Error("Expected row");
  return result;
}

describe("table Canvas row visibility", () => {
  it("removes hidden rows from layout and selection targets while preserving every source node", () => {
    const f = fixture({ hidden: [1, 3] });
    try {
      const projection = projectEditorStateForTest(f.editor).children[0];
      expect(projection?.kind).toBe("block-grid");
      if (projection?.kind !== "block-grid") throw new Error("Expected grid");
      expect(projection.children).toHaveLength(4);
      expect(projection.rowHeights).toEqual([40, 40]);
      expect(projection.cells.map((cell) => [cell.key, cell.row])).toEqual([
        [f.cellKeys[0], 0],
        [f.cellKeys[2], 1],
      ]);
      const grid = layout(f.editor).blocks[0]!.grid!;
      expect(grid.rowOffsets).toEqual([0, 40, 80]);
      expect(
        grid.cells.flatMap((cell) => cell.blocks.map((block) => block.text)),
      ).toEqual(["row-0", "row-2"]);
      expect(
        dispatch(f.editor, SET_CANVAS_TABLE_SELECTION_COMMAND, {
          gridKey: f.tableKey,
          anchorCellKey: f.cellKeys[0]!,
          focusCellKey: f.cellKeys[1]!,
        }),
      ).toBe(false);
      expect(
        dispatch(f.editor, SET_CANVAS_TABLE_SELECTION_COMMAND, {
          gridKey: f.tableKey,
          anchorCellKey: f.cellKeys[0]!,
          focusCellKey: f.cellKeys[2]!,
        }),
      ).toBe(true);
      f.editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isTableSelection(selection)).toBe(true);
        expect($getRoot().getTextContent()).toContain("row-1");
        expect($getRoot().getTextContent()).toContain("row-3");
      });
    } finally {
      f.editor.dispose();
    }
  });

  it("uses a hidden structural container when every row is hidden", () => {
    const f = fixture({ hidden: [0, 1], rows: 2 });
    try {
      expect(projectEditorStateForTest(f.editor).children[0]).toMatchObject({
        kind: "block-container",
        visibility: "hidden",
        children: expect.any(Array),
      });
      expect(layout(f.editor).blocks).toHaveLength(0);
      f.editor
        .getEditorState()
        .read(() => expect($getRoot().getTextContent()).toContain("row-1"));
    } finally {
      f.editor.dispose();
    }
  });

  it("renders design markers and reacts to presentation policy without changing document state", () => {
    const showHiddenRows = signal(false);
    const f = fixture({
      hidden: [1],
      rows: 2,
      showHiddenRows: showHiddenRows,
    });
    try {
      const before = JSON.stringify(f.editor.getEditorState().toJSON());
      expect(layout(f.editor).blocks[0]!.grid!.cells).toHaveLength(1);
      showHiddenRows.value = true;
      const grid = projectEditorStateForTest(f.editor).children[0];
      if (grid?.kind !== "block-grid") throw new Error("Expected grid");
      expect(grid.cells).toHaveLength(2);
      expect(grid.cells[1]?.chromeStyle?.collapsedBorderColor).toBe(
        DEFAULT_TABLE_VISUAL_THEME.hiddenRow,
      );
      expect(JSON.stringify(f.editor.getEditorState().toJSON())).toBe(before);
    } finally {
      f.editor.dispose();
    }
  });

  it("maps accepted resize and reorder indices to durable logical rows", () => {
    const f = fixture({ hidden: [1] });
    try {
      expect(
        dispatch(f.editor, RESIZE_CANVAS_TABLE_GRID_COMMAND, {
          gridKey: f.tableKey,
          axis: "row",
          trackIndex: 1,
          trackSizes: [40, 70, 40],
        }),
      ).toBe(true);
      f.editor.getEditorState().read(() => {
        expect(row(f.rowKeys[2]!).getHeight()).toBe(70);
        expect(row(f.rowKeys[1]!).getHeight()).toBeUndefined();
      });
      expect(
        dispatch(f.editor, TABLE_CONTROLS_ACTION_COMMAND, {
          kind: "move",
          gridKey: f.tableKey,
          axis: "row",
          sourceCellKey: f.cellKeys[2]!,
          fromIndex: 1,
          toIndex: 2,
        }),
      ).toBe(true);
      f.editor.getEditorState().read(() => {
        const table = $getNodeByKey(f.tableKey) as TableNode;
        expect(table.getChildrenKeys()).toEqual([
          f.rowKeys[0],
          f.rowKeys[1],
          f.rowKeys[3],
          f.rowKeys[2],
        ]);
      });
    } finally {
      f.editor.dispose();
    }
  });

  it("paginates only visible rows and repeats only the remaining visible header", () => {
    const f = fixture({ hidden: [0, 3], rows: 6, headerRows: 2 });
    try {
      const artifact = fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({
          id: "visible-table-rows",
          layout: layout(f.editor),
        }),
        fragmentainerAt: (index) => ({
          id: `frame-${index}`,
          rect: { x: 0, y: 0, width: 80, height: 90 },
          blockSize: 90,
          writingMode: "horizontal-tb",
        }),
      });
      expect(artifact.completed).toBe(true);
      expect(fragmentHeights(artifact)).toEqual([80, 80, 80]);
      for (let index = 0; index < artifact.fragments.length; index++) {
        const keys = fragmentGrid(artifact, index).cells.map(
          (cell) => cell.source.key,
        );
        expect(keys).toContain(f.cellKeys[1]);
        expect(keys).not.toContain(f.cellKeys[0]);
        expect(keys).not.toContain(f.cellKeys[3]);
      }
    } finally {
      f.editor.dispose();
    }
  });

  it("excludes a completely hidden spanning group without splitting the stored span", () => {
    const f = fixture({ hidden: [] });
    try {
      f.editor.update(
        () => {
          const first = row(f.rowKeys[1]!).getFirstChild();
          const covered = row(f.rowKeys[2]!).getFirstChild();
          if (!$isTableCellNode(first) || !$isTableCellNode(covered))
            throw new Error("Expected cells");
          first.setRowSpan(2);
          covered.remove();
          $setTableRowsProperties(
            [1, 2].map((index) => ({
              row: row(f.rowKeys[index]!),
              properties: { name: "", visible: false },
            })),
          );
        },
        { discrete: true },
      );
      const grid = layout(f.editor).blocks[0]!.grid!;
      expect(grid.cells.map((cell) => cell.source.key)).toEqual([
        f.cellKeys[0],
        f.cellKeys[3],
      ]);
      expect(grid.rowOffsets).toEqual([0, 40, 80]);
      const projection = projectEditorStateForTest(f.editor).children[0];
      if (projection?.kind !== "block-grid") throw new Error("Expected grid");
      expect(projection.controls?.reorder).toBe(false);
      f.editor.getEditorState().read(() => {
        const cell = $getNodeByKey(f.cellKeys[1]!);
        if (!$isTableCellNode(cell)) throw new Error("Expected spanning cell");
        expect(cell.getRowSpan()).toBe(2);
        expect(cell.getTextContent()).toBe("row-1");
      });
    } finally {
      f.editor.dispose();
    }
  });

  it("preserves source row striping when preceding rows are hidden", () => {
    const f = fixture({ hidden: [0], rows: 2 });
    try {
      f.editor.update(
        () => ($getNodeByKey(f.tableKey) as TableNode).setRowStriping(true),
        { discrete: true },
      );
      const grid = projectEditorStateForTest(f.editor).children[0];
      if (grid?.kind !== "block-grid") throw new Error("Expected grid");
      expect(grid.cells[0]?.chromeStyle?.background).toEqual({
        kind: "solid",
        color: "#f8fafc",
      });
    } finally {
      f.editor.dispose();
    }
  });

  it("retains spans in visible groups", () => {
    const f = fixture({ hidden: [0] });
    try {
      f.editor.update(
        () => {
          const first = row(f.rowKeys[1]!).getFirstChild();
          const covered = row(f.rowKeys[2]!).getFirstChild();
          if (!$isTableCellNode(first) || !$isTableCellNode(covered))
            throw new Error("Expected cells");
          first.setRowSpan(2);
          covered.remove();
        },
        { discrete: true },
      );
      const projection = projectEditorStateForTest(f.editor).children[0];
      if (projection?.kind !== "block-grid") throw new Error("Expected grid");
      expect(projection.cells[0]).toMatchObject({
        key: f.cellKeys[1],
        row: 0,
        rowSpan: 2,
      });
      f.editor.getEditorState().read(() => {
        const source = tableStructureOf($getNodeByKey(f.tableKey) as TableNode);
        expect(
          createTablePresentationSnapshot(source, false).logicalRowIndices,
        ).toEqual([1, 2, 3]);
      });
    } finally {
      f.editor.dispose();
    }
  });
});

function tableStructureOf(table: Parameters<typeof $readTableTopology>[0]) {
  return createTableStructureSnapshot($readTableTopology(table));
}
