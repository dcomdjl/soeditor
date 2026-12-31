import { $isTableSelection } from "@lexical/table";
import { $getSelection } from "lexical";

import {
  resolveSelectionTableContext,
  tableSelectionRowsHaveSameVisibility,
} from "./selection.js";

export type TableCellVerticalAlignment = "top" | "middle" | "bottom";

/** Read-only toolbar state. Mutations still resolve the live command context. */
export interface TableEditingState {
  readonly tableKey: string;
  readonly rowCount: number;
  readonly columnCount: number;
  readonly selectedCellCount: number;
  readonly rowKey: string | null;
  readonly rowHeight: number | null;
  readonly columnWidths: readonly number[] | null;
  readonly canMerge: boolean;
  readonly canUnmerge: boolean;
  readonly verticalAlignment: TableCellVerticalAlignment | null;
}

export function $getTableEditingState(): TableEditingState | null {
  const context = resolveSelectionTableContext();
  if (context === null) return null;
  const { rectangle, table, topology } = context;
  const row =
    rectangle.minRow === rectangle.maxRow
      ? topology.rows[rectangle.minRow]!
      : null;
  const columnWidths = table.getColWidths();
  const alignments = new Set(
    rectangle.cells.map((cell) => {
      const value = cell.getVerticalAlign();
      return value === "middle" || value === "bottom" ? value : "top";
    }),
  );
  return Object.freeze({
    tableKey: table.getKey(),
    rowCount: topology.rowCount,
    columnCount: topology.columnCount,
    selectedCellCount: rectangle.cells.length,
    rowKey: row?.getKey() ?? null,
    rowHeight: row?.getHeight() ?? null,
    columnWidths:
      columnWidths === undefined ? null : Object.freeze([...columnWidths]),
    canMerge:
      $isTableSelection($getSelection()) &&
      rectangle.cells.length > 1 &&
      tableSelectionRowsHaveSameVisibility(context),
    canUnmerge:
      context.anchorCell.is(context.focusCell) &&
      (context.anchorCell.getColSpan() > 1 ||
        context.anchorCell.getRowSpan() > 1),
    verticalAlignment: alignments.size === 1 ? [...alignments][0]! : null,
  });
}
