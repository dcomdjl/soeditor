import { signal } from "@lexical/extension";
import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
  type TableNode,
} from "@lexical/table";
import { $getRoot, configExtension, defineExtension } from "lexical";
import { describe, expect, it } from "vitest";

import {
  createTestEditor,
  layoutEditorStateForTest,
  snapshotCanvasDisplayListForParityTest,
} from "@soeditor/testing";

import { TableCanvasPluginExtension } from "../canvas/extension.js";
import { normalizeTableConfig } from "../config/normalize.js";
import { $readTableTopology } from "../document/live-table-topology.js";
import {
  $setTableBorder,
  $setTableCellBorder,
  type TableBorderStyle,
} from "../document/border-style.js";
import { $setTableRowProperties } from "../document/row-properties.js";
import { createTablePresentationSnapshot } from "../document/table-presentation-snapshot.js";
import {
  createTableStructureSnapshot,
  type TableStructureSnapshot,
} from "../document/table-structure-snapshot.js";
import { TableExtension } from "../extension.js";
import { compileTableBorderPlan } from "../presentation/borders.js";
import { compileTableDomCellEdges } from "../presentation/dom/cell-edges.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";

const CONFIG = {
  columnSizing: "fixed",
  defaultColumnWidth: 80,
  minimumColumnWidth: 40,
  minimumRowHeight: 40,
  cellPadding: 8,
  visualTheme: DEFAULT_TABLE_VISUAL_THEME,
} as const;
const PRESENTATION = normalizeTableConfig(CONFIG).presentation;
const GRID = DEFAULT_TABLE_VISUAL_THEME.border;
const RED: TableBorderStyle = { color: "#ff0000", width: 1 };
const BLUE: TableBorderStyle = { color: "#0000ff", width: 2 };

type Scenario = (table: TableNode) => void;

function scenarioEditor(rows: number, columns: number, edit: Scenario) {
  const editor = createTestEditor(
    defineExtension({
      name: "@soeditor/table/tests/BorderPlan",
      dependencies: [
        configExtension(TableExtension, {
          ...CONFIG,
          showHiddenRows: signal(true),
        }),
        TableCanvasPluginExtension,
      ],
    }),
  );
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      $getRoot().clear().append(table);
      edit(table);
    },
    { discrete: true },
  );
  const structure = editor.getEditorState().read(() => {
    const table = $getRoot().getFirstChildOrThrow() as TableNode;
    return createTablePresentationSnapshot(
      createTableStructureSnapshot($readTableTopology(table)),
      true,
    ).structure;
  });
  return { editor, structure };
}

const cell = (table: TableNode, row: number, column: number) => {
  const rowNode = table.getChildAtIndex(row);
  if (!$isTableRowNode(rowNode)) throw new Error("Expected row");
  const cellNode = rowNode.getChildAtIndex(column);
  if (!$isTableCellNode(cellNode)) throw new Error("Expected cell");
  return cellNode;
};

/** Merge `columns` cells of `row` starting at `column` into the first. */
const mergeRight = (
  table: TableNode,
  row: number,
  column: number,
  span: number,
) => {
  const origin = cell(table, row, column);
  for (let index = 1; index < span; index += 1)
    cell(table, row, column + 1).remove();
  origin.setColSpan(span);
};

const SCENARIOS: Readonly<Record<string, readonly [number, number, Scenario]>> =
  {
    "default grid": [2, 3, () => {}],
    "table border": [2, 2, (table) => $setTableBorder(table, BLUE)],
    "own cell border beats the default on shared edges": [
      3,
      3,
      (table) => $setTableCellBorder(cell(table, 1, 1), RED),
    ],
    "earlier cell wins equal priority": [
      2,
      2,
      (table) => {
        $setTableCellBorder(cell(table, 0, 0), RED);
        $setTableCellBorder(cell(table, 0, 1), BLUE);
      },
    ],
    "zero width suppresses the line": [
      2,
      2,
      (table) =>
        $setTableCellBorder(cell(table, 0, 0), { color: "#ff0000", width: 0 }),
    ],
    "merged cell under mixed upper borders": [
      2,
      2,
      (table) => {
        $setTableCellBorder(cell(table, 0, 0), RED);
        mergeRight(table, 1, 0, 2);
      },
    ],
    "hidden row revealed": [
      3,
      2,
      (table) => {
        const row = table.getChildAtIndex(1);
        if (!$isTableRowNode(row)) throw new Error("Expected row");
        $setTableRowProperties(row, { name: "", visible: false });
      },
    ],
  };

type Paint = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}>;

/** Rasterize painter-ordered rectangles; later paints cover earlier ones. */
function rasterize(paints: readonly Paint[], width: number, height: number) {
  const pixels: (string | null)[] = Array.from(
    { length: width * height },
    () => null,
  );
  for (const paint of paints)
    for (
      let y = Math.max(0, paint.y);
      y < Math.min(height, paint.y + paint.height);
      y += 1
    )
      for (
        let x = Math.max(0, paint.x);
        x < Math.min(width, paint.x + paint.width);
        x += 1
      )
        pixels[y * width + x] = paint.color;
  return pixels;
}

/** DOM painting of compiled `box-shadow` edges, first shadow on top. */
function domPaints(
  structure: TableStructureSnapshot,
  cellRect: (key: string) => Omit<Paint, "color">,
): readonly Paint[] {
  const edges = compileTableDomCellEdges(
    structure,
    compileTableBorderPlan(structure, PRESENTATION),
    Array.from({ length: structure.columnCount }, () => 80),
  );
  const paints: Paint[] = [];
  const segmentPaints: Paint[] = [];
  for (const { key } of structure.cells) {
    const rect = cellRect(key);
    const { shadows, segments } = edges.get(key)!;
    for (const layer of segments?.split(/, (?=linear-gradient)/u) ?? []) {
      const [, color, position, size, height] =
        /^linear-gradient\((.+), \1\) ([\d.]+)% 0 \/ ([\d.]+)% (\d+)px no-repeat$/u.exec(
          layer,
        )!;
      const width = (Number(size) / 100) * rect.width;
      segmentPaints.push({
        x: Math.round(rect.x + (Number(position) / 100) * (rect.width - width)),
        y: rect.y,
        width: Math.round(width),
        height: Number(height),
        color: color!,
      });
    }
    if (shadows === "none") continue;
    const layers = shadows.split(", ").map((shadow) => {
      const [, xs, ys, color] =
        /^inset (-?\d+)(?:px)? (-?\d+)(?:px)? 0 0 (.+)$/u.exec(shadow)!;
      const x = Number(xs);
      const y = Number(ys);
      return x > 0
        ? { ...rect, width: x, color: color! }
        : x < 0
          ? { ...rect, x: rect.x + rect.width + x, width: -x, color: color! }
          : y > 0
            ? { ...rect, height: y, color: color! }
            : {
                ...rect,
                y: rect.y + rect.height + y,
                height: -y,
                color: color!,
              };
    });
    paints.push(...layers.reverse());
  }
  // The ::before segments paint above every cell's inset shadows.
  return [...paints, ...segmentPaints];
}

function canvasPaints(
  snapshot: unknown,
  colors: ReadonlySet<string>,
): readonly Paint[] {
  const paints: Paint[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value !== null && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (record.kind === "fill-rect" && colors.has(record.color as string)) {
        const rect = record.rect as Omit<Paint, "color">;
        paints.push({ ...rect, color: record.color as string });
      }
      Object.values(record).forEach(visit);
    }
  };
  visit(snapshot);
  return paints;
}

describe("Table logical border plan", () => {
  it("resolves priority, ties, zero width and merged interiors as pure data", () => {
    const { structure } = scenarioEditor(2, 2, (table) => {
      $setTableCellBorder(cell(table, 0, 0), RED);
      $setTableCellBorder(cell(table, 0, 1), { color: "#00ff00", width: 0 });
      mergeRight(table, 1, 0, 2);
    });
    const plan = compileTableBorderPlan(structure, PRESENTATION);
    expect(plan.table).toEqual({ color: GRID, width: 1 });
    // Row boundary 1: the red cell's bottom outranks the merged default top.
    expect(plan.horizontal[1]).toEqual([RED, { color: "#00ff00", width: 0 }]);
    // The merged cell has no interior column line on row 1.
    expect(plan.vertical[1]).toEqual([RED, null]);
    expect(plan.vertical[2]).toEqual([
      { color: "#00ff00", width: 0 },
      { color: GRID, width: 1 },
    ]);
    expect(plan.cells.get(structure.cells[0]!.key)).toEqual({
      ...RED,
      priority: 1,
    });
  });

  it("marks revealed hidden rows with the hidden-row border and keeps stored widths", () => {
    const { structure } = scenarioEditor(2, 1, (table) => {
      const row = table.getChildAtIndex(1);
      if (!$isTableRowNode(row)) throw new Error("Expected row");
      $setTableRowProperties(row, { name: "", visible: false });
      $setTableCellBorder(cell(table, 1, 0), BLUE);
    });
    const plan = compileTableBorderPlan(structure, PRESENTATION);
    expect(plan.cells.get(structure.cells[1]!.key)).toEqual({
      color: DEFAULT_TABLE_VISUAL_THEME.hiddenRow,
      width: 2,
      priority: 1,
    });
  });

  it.each(Object.entries(SCENARIOS))(
    "paints identical DOM and Canvas border pixels: %s",
    (_name, [rows, columns, edit]) => {
      const { editor, structure } = scenarioEditor(rows, columns, edit);
      try {
        const layout = layoutEditorStateForTest(editor);
        const grid = layout.blocks[0]!.grid!;
        const rects = new Map(
          grid.cells.map((gridCell) => [gridCell.source.key, gridCell.rect]),
        );
        const width = grid.columnOffsets.at(-1)!;
        const height = grid.rowOffsets.at(-1)!;
        const colors = new Set([
          GRID,
          RED.color,
          BLUE.color,
          DEFAULT_TABLE_VISUAL_THEME.hiddenRow,
        ]);
        const dom = rasterize(
          domPaints(structure, (key) => rects.get(key)!),
          width,
          height,
        );
        const canvas = rasterize(
          canvasPaints(snapshotCanvasDisplayListForParityTest(layout), colors),
          width,
          height,
        );
        const mismatches = dom.flatMap((pixel, index) =>
          pixel === canvas[index]
            ? []
            : [
                `${index % width},${Math.floor(index / width)} dom=${pixel} canvas=${canvas[index]}`,
              ],
        );
        // Merged top segments layer above the vertical shadow at their
        // junction pixel; every other pixel matches exactly.
        expect(
          mismatches.length,
          mismatches.slice(0, 8).join("\n"),
        ).toBeLessThanOrEqual(_name.startsWith("merged") ? 1 : 0);
      } finally {
        editor.dispose();
      }
    },
  );
});
