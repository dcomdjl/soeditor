import { TableCellHeaderStates } from "@lexical/table";

import type {
  CanvasBlockGridCell,
  CanvasBlockGridCellChromeStyle,
  CanvasGlyphStyle,
} from "@soeditor/surface-canvas/extension";

import type { TableRuntimeConfig } from "../../config/types.js";
import type { TableBorderPlan } from "../../presentation/borders.js";
import type {
  TableStructureCellSnapshot,
  TableStructureSnapshot,
} from "../../document/table-structure-snapshot.js";
import type { TableFragmentationIntent } from "../../fragmentation/types.js";

/** Compile validated Table topology into product-neutral block-grid cells. */
export function createTableGridCells(
  structure: TableStructureSnapshot,
  config: TableRuntimeConfig,
  borders: TableBorderPlan,
  fragmentationIntent: TableFragmentationIntent,
  logicalRowIndices: readonly number[],
): readonly CanvasBlockGridCell[] {
  const cells: CanvasBlockGridCell[] = [];
  const fragmentationByCellKey = new Map(
    fragmentationIntent.cells.map((cell) => [cell.key, cell.fragmentation]),
  );
  const striped = structure.rowStriping;
  for (const cell of structure.cells) {
    const { row, column, rowSpan, columnSpan } = cell;
    const verticalAlign = resolveVerticalAlign(cell);
    const styles = resolveCellStyles(
      cell,
      logicalRowIndices[row]!,
      striped,
      config,
      borders,
      structure.rowVisible[row] === false,
    );
    const fragmentation = fragmentationByCellKey.get(cell.key);
    if (fragmentation === undefined) {
      throw new Error(
        `TABLE_FRAGMENTATION_PLAN_INVALID: TableCellNode ${cell.key} has no cell fragmentation policy`,
      );
    }
    cells.push(
      Object.freeze({
        key: cell.key,
        row,
        column,
        ...(rowSpan === 1 ? {} : { rowSpan }),
        ...(columnSpan === 1 ? {} : { columnSpan }),
        ...(verticalAlign === undefined ? {} : { verticalAlign }),
        fragmentation,
        ...styles,
      }),
    );
  }
  return Object.freeze(cells);
}

export function resolveTableRowHeights(
  structure: TableStructureSnapshot,
  config: TableRuntimeConfig,
): readonly number[] {
  const layout = config.layout;
  return Object.freeze(
    structure.rowHeights.map((stored) => {
      if (stored === undefined) {
        return layout.minimumRowHeight;
      }
      return Math.max(layout.minimumRowHeight, stored);
    }),
  );
}

function resolveVerticalAlign(
  cell: TableStructureCellSnapshot,
): CanvasBlockGridCell["verticalAlign"] {
  const verticalAlign = cell.verticalAlign;
  return verticalAlign === "middle"
    ? "center"
    : verticalAlign === "bottom"
      ? "end"
      : undefined;
}

function resolveCellStyles(
  cell: TableStructureCellSnapshot,
  row: number,
  striped: boolean,
  config: TableRuntimeConfig,
  borders: TableBorderPlan,
  hiddenRow: boolean,
): Readonly<{
  readonly textStyle?: CanvasGlyphStyle;
  readonly chromeStyle?: CanvasBlockGridCellChromeStyle;
}> {
  const { presentation } = config;
  const border = borders.cells.get(cell.key)!;
  const isHeader = cell.headerState !== TableCellHeaderStates.NO_STATUS;
  const storedBackground = cell.backgroundColor;
  const backgroundColor =
    storedBackground !== null && storedBackground.trim().length > 0
      ? storedBackground
      : isHeader
        ? presentation.cell.headerSurface
        : striped && row % 2 === 1
          ? presentation.cell.stripedSurface
          : presentation.cell.surface;
  return Object.freeze({
    textStyle: Object.freeze({
      color: hiddenRow
        ? presentation.hiddenRow.foreground
        : presentation.cell.foreground,
      ...(isHeader ? { fontWeight: presentation.headerFontWeight } : {}),
    }),
    chromeStyle: Object.freeze({
      // Priority-0 cells inherit the grid default; the kernel reduces the
      // same inputs with the plan's collapsed-border rule.
      ...(border.priority === 0
        ? {}
        : {
            collapsedBorderColor: border.color,
            collapsedBorderWidth: border.width,
          }),
      background: Object.freeze({ kind: "solid", color: backgroundColor }),
    }),
  });
}
