import {
  $computeTableMapSkipCellCheck,
  $isTableNode,
  type TableCellNode,
  type TableMapType,
  type TableNode,
  type TableRowNode,
} from "@lexical/table";
import { $getNodeByKey, type NodeKey } from "lexical";

export interface LiveTableCellPlacement {
  readonly cell: TableCellNode;
  readonly row: number;
  readonly column: number;
}

/**
 * One read of the direct TableNode → RowNode → CellNode graph and its map.
 *
 * Direct row/cell ownership and merged-row visibility are asserted once by
 * the editor-wide RootNode transform (see `registerTableRowPropertiesValidation`);
 * readers trust Lexical's parent/child relationships and only derive the map.
 */
export interface LiveTableTopology {
  readonly table: TableNode;
  readonly rows: readonly TableRowNode[];
  readonly cells: readonly TableCellNode[];
  readonly placements: readonly LiveTableCellPlacement[];
  readonly placementByKey: ReadonlyMap<NodeKey, LiveTableCellPlacement>;
  readonly map: TableMapType;
  readonly rowCount: number;
  readonly columnCount: number;
}

export function $readTableTopology(table: TableNode): LiveTableTopology {
  // Direct row/cell types are a document invariant (see RootNode transform).
  const rows = table.getChildren() as TableRowNode[];
  const cells = rows.flatMap((row) => row.getChildren() as TableCellNode[]);
  const [map] = $computeTableMapSkipCellCheck(table, null, null);
  const rowCount = map.length;
  const columnCount = map[0]?.length ?? 0;
  const placementByKey = new Map<NodeKey, LiveTableCellPlacement>();
  for (let row = 0; row < rowCount; row += 1) {
    const mapRow = map[row]!;
    if (mapRow.length !== columnCount) break;
    for (let column = 0; column < columnCount; column += 1) {
      const entry = mapRow[column];
      if (entry?.startRow === row && entry.startColumn === column) {
        placementByKey.set(
          entry.cell.getKey(),
          Object.freeze({ cell: entry.cell, row, column }),
        );
      }
    }
  }
  if (
    columnCount === 0 ||
    rowCount !== rows.length ||
    placementByKey.size !== cells.length ||
    map.some((mapRow) => mapRow.length !== columnCount)
  ) {
    throw new Error(
      `TableNode ${table.getKey()} does not form a rectangular cell map`,
    );
  }
  return Object.freeze({
    table,
    rows: Object.freeze(rows),
    cells: Object.freeze(cells),
    placements: Object.freeze(
      cells.map((cell) => placementByKey.get(cell.getKey())!),
    ),
    placementByKey,
    map,
    rowCount,
    columnCount,
  });
}

/** Resolve a command target key; `null` only when it is not an attached table. */
export function $resolveTableTopology(
  tableKey: NodeKey,
): LiveTableTopology | null {
  const table = $getNodeByKey(tableKey);
  return $isTableNode(table) && table.isAttached()
    ? $readTableTopology(table)
    : null;
}
