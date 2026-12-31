import {
  $computeTableCellRectBoundary,
  $isTableCellNode,
  $isTableSelection,
  type TableCellNode,
  type TableNode,
  type TableSelection,
} from "@lexical/table";
import {
  $getSelection,
  $isRangeSelection,
  type NodeKey,
  type RangeSelection,
} from "lexical";

import {
  $readTableTopology,
  $resolveTableTopology,
  type LiveTableTopology,
} from "../document/live-table-topology.js";
import { $getTableRowProperties } from "../document/row-properties.js";
import { findNearestTableCell } from "../document/table-target.js";

export interface TableSelectionRectangle {
  readonly cells: readonly TableCellNode[];
  readonly focusRow: number;
  readonly minRow: number;
  readonly maxRow: number;
  readonly minColumn: number;
  readonly maxColumn: number;
  readonly rowCount: number;
  readonly columnCount: number;
}

/** One live read shared by a command: target topology plus selection rectangle. */
export interface TableCommandContext {
  readonly table: TableNode;
  readonly topology: LiveTableTopology;
  readonly selection: RangeSelection | TableSelection;
  readonly anchorCell: TableCellNode;
  readonly focusCell: TableCellNode;
  readonly rectangle: TableSelectionRectangle;
}

export function resolveCurrentTableSelection(): TableCommandContext | null {
  const selection = $getSelection();
  return $isTableSelection(selection)
    ? resolveTableCommandContext(selection.tableKey, true)
    : null;
}

/** Context of the table directly owning the selection anchor. */
export function resolveSelectionTableContext(): TableCommandContext | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) && !$isTableSelection(selection))
    return null;
  const cell = findNearestTableCell(selection.anchor.getNode());
  return cell === null
    ? null
    : resolveTableCommandContext(getDirectTable(cell).getKey());
}

/**
 * Resolve a command's table key against the current selection. `null`
 * means the selection does not address a rectangle of that table.
 */
export function resolveTableCommandContext(
  tableKey: NodeKey,
  requireTableSelection = false,
): TableCommandContext | null {
  const topology = $resolveTableTopology(tableKey);
  const selection = $getSelection();
  if (
    topology === null ||
    !($isRangeSelection(selection) || $isTableSelection(selection)) ||
    (requireTableSelection && !$isTableSelection(selection)) ||
    ($isTableSelection(selection) &&
      (!selection.isValid() || selection.tableKey !== tableKey))
  ) {
    return null;
  }
  const anchorCell = findNearestTableCell(selection.anchor.getNode());
  const focusCell = findNearestTableCell(selection.focus.getNode());
  if (
    anchorCell === null ||
    focusCell === null ||
    !topology.placementByKey.has(anchorCell.getKey()) ||
    !topology.placementByKey.has(focusCell.getKey())
  ) {
    return null;
  }
  const rectangle = computeClosedSelectionRectangle(
    topology,
    anchorCell,
    focusCell,
  );
  if (
    $isTableSelection(selection) &&
    !tableSelectionExactlyMatchesRectangle(selection, topology, rectangle)
  ) {
    return null;
  }
  return {
    anchorCell,
    focusCell,
    rectangle,
    selection,
    table: topology.table,
    topology,
  };
}

/** Select the inserted cell on the focus row; the insertion owns the map. */
export function selectInsertedColumnCell(
  context: TableCommandContext,
  column: number,
): void {
  $readTableTopology(context.table).map[context.rectangle.focusRow]![
    column
  ]!.cell.selectStart();
}

/** A cell's direct table; ownership is a document invariant. */
export function getDirectTable(cell: TableCellNode): TableNode {
  return cell.getParentOrThrow().getParentOrThrow() as TableNode;
}

function computeClosedSelectionRectangle(
  topology: LiveTableTopology,
  anchorCell: TableCellNode,
  focusCell: TableCellNode,
): TableSelectionRectangle {
  const { map, rowCount, columnCount } = topology;
  const anchor = topology.placementByKey.get(anchorCell.getKey())!;
  const focus = topology.placementByKey.get(focusCell.getKey())!;
  const { minRow, minColumn, maxRow, maxColumn } =
    $computeTableCellRectBoundary(
      map,
      map[anchor.row]![anchor.column]!,
      map[focus.row]![focus.column]!,
    );

  const seen = new Set<NodeKey>();
  const cells: TableCellNode[] = [];
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let column = minColumn; column <= maxColumn; column += 1) {
      const cell = map[row]![column]!.cell;
      if (!seen.has(cell.getKey())) {
        seen.add(cell.getKey());
        cells.push(cell);
      }
    }
  }
  return {
    cells,
    columnCount,
    focusRow: focus.row,
    maxColumn,
    maxRow,
    minColumn,
    minRow,
    rowCount,
  };
}

function tableSelectionExactlyMatchesRectangle(
  selection: TableSelection,
  topology: LiveTableTopology,
  rectangle: TableSelectionRectangle,
): boolean {
  const selectedKeys = new Set(
    selection
      .getNodes()
      .filter($isTableCellNode)
      .map((cell) => cell.getKey())
      .filter((key) => topology.placementByKey.has(key)),
  );
  return (
    selectedKeys.size === rectangle.cells.length &&
    rectangle.cells.every((cell) => selectedKeys.has(cell.getKey()))
  );
}

/** Merged cells cannot cover rows with different durable visibility. */
export function tableSelectionRowsHaveSameVisibility(
  context: TableCommandContext,
): boolean {
  const rows = context.topology.rows.slice(
    context.rectangle.minRow,
    context.rectangle.maxRow + 1,
  );
  const visible = $getTableRowProperties(rows[0]!).visible;
  return rows.every((row) => $getTableRowProperties(row).visible === visible);
}
