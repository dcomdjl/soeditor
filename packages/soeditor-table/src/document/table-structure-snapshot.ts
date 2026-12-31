import { $isTableNode, type TableCellNode } from "@lexical/table";
import { $isElementNode, type LexicalNode, type NodeKey } from "lexical";

import {
  $resolveTableTopology,
  type LiveTableTopology,
} from "./live-table-topology.js";
import {
  $getTableRowBreakInside,
  type TableRowBreakInside,
} from "./row-break-inside.js";
import { $getTableRowProperties } from "./row-properties.js";
import {
  $getTableBorder,
  $getTableCellBorder,
  type TableBorderStyle,
} from "./border-style.js";

export interface TableStructureCellSnapshot {
  readonly key: NodeKey;
  readonly row: number;
  readonly column: number;
  readonly rowSpan: number;
  readonly columnSpan: number;
  readonly headerState: number;
  readonly backgroundColor: string | null;
  readonly border: TableBorderStyle | null;
  readonly verticalAlign: string | undefined;
  readonly nestedTableKeys: readonly NodeKey[];
}

/**
 * Deep-frozen, Surface-neutral structural projection of one live TableNode.
 *
 * The snapshot deliberately contains no cell body text or LexicalNode
 * references. Editing commands re-read a LiveTableTopology by key;
 * read-only presentation/interaction/fragmentation compilers consume this
 * disposable snapshot instead of reinterpreting the live table independently.
 */
export interface TableStructureSnapshot {
  readonly tableKey: NodeKey;
  readonly rowCount: number;
  readonly columnCount: number;
  readonly rowKeys: readonly NodeKey[];
  readonly mapCellKeys: readonly (readonly NodeKey[])[];
  readonly cells: readonly TableStructureCellSnapshot[];
  readonly rowHeights: readonly (number | undefined)[];
  readonly rowVisible: readonly boolean[];
  readonly rowBreakInside: readonly TableRowBreakInside[];
  readonly columnWidths: readonly number[] | undefined;
  readonly rowStriping: boolean;
  readonly border: TableBorderStyle | null;
  /** Inline placement from the official TableNode format (`center`/`right`). */
  readonly alignment: TableAlignment;
  readonly simpleTable: boolean;
}

export type TableAlignment = "start" | "center" | "end";

export function createTableStructureSnapshot(
  topology: LiveTableTopology,
): TableStructureSnapshot {
  const table = topology.table;
  const storedColumnWidths = table.getColWidths();
  const cells = Object.freeze(
    topology.placements.map(({ cell, row, column }) =>
      Object.freeze({
        key: cell.getKey(),
        row,
        column,
        rowSpan: cell.getRowSpan(),
        columnSpan: cell.getColSpan(),
        headerState: cell.getHeaderStyles(),
        backgroundColor: cell.getBackgroundColor(),
        border: $getTableCellBorder(cell),
        verticalAlign: cell.getVerticalAlign(),
        nestedTableKeys: findNearestNestedTableKeys(cell),
      }),
    ),
  );
  const simpleTable =
    cells.length === topology.rowCount * topology.columnCount &&
    cells.every((cell) => cell.rowSpan === 1 && cell.columnSpan === 1);
  return Object.freeze({
    tableKey: table.getKey(),
    rowCount: topology.rowCount,
    columnCount: topology.columnCount,
    rowKeys: Object.freeze(topology.rows.map((row) => row.getKey())),
    mapCellKeys: Object.freeze(
      topology.map.map((mapRow) =>
        Object.freeze(mapRow.map((entry) => entry.cell.getKey())),
      ),
    ),
    cells,
    rowHeights: Object.freeze(topology.rows.map((row) => row.getHeight())),
    rowVisible: Object.freeze(
      topology.rows.map((row) => $getTableRowProperties(row).visible),
    ),
    rowBreakInside: Object.freeze(topology.rows.map($getTableRowBreakInside)),
    columnWidths:
      storedColumnWidths === undefined
        ? undefined
        : Object.freeze([...storedColumnWidths]),
    rowStriping: table.getRowStriping(),
    border: $getTableBorder(table),
    alignment: resolveTableAlignment(table.getFormatType()),
    simpleTable,
  });
}

export function resolveTableStructureSnapshotByKey(
  tableKey: NodeKey,
): TableStructureSnapshot | null {
  const topology = $resolveTableTopology(tableKey);
  return topology === null ? null : createTableStructureSnapshot(topology);
}

/** Lexical's table theme only styles `center` and `right`; others start-align. */
function resolveTableAlignment(format: string): TableAlignment {
  return format === "center" ? "center" : format === "right" ? "end" : "start";
}

function findNearestNestedTableKeys(cell: TableCellNode): readonly NodeKey[] {
  const tableKeys: NodeKey[] = [];
  const visit = (node: LexicalNode): void => {
    if ($isTableNode(node)) {
      tableKeys.push(node.getKey());
      return;
    }
    if ($isElementNode(node)) {
      for (const child of node.getChildren()) {
        visit(child);
      }
    }
  };
  for (const child of cell.getChildren()) {
    visit(child);
  }
  return Object.freeze(tableKeys);
}
