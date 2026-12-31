import type { TableStructureSnapshot } from "./table-structure-snapshot.js";

export interface TablePresentationSnapshot {
  readonly structure: TableStructureSnapshot;
  /** Accepted presentation row indices translated back to durable logical rows. */
  readonly logicalRowIndices: readonly number[];
}

/** Derive visible topology without copying or rewriting any cell body. */
export function createTablePresentationSnapshot(
  source: TableStructureSnapshot,
  showHiddenRows: boolean,
): TablePresentationSnapshot {
  const logicalRowIndices = Object.freeze(
    source.rowKeys.flatMap((_, row) =>
      showHiddenRows || source.rowVisible[row] ? [row] : [],
    ),
  );
  if (logicalRowIndices.length === source.rowCount) {
    return Object.freeze({ structure: source, logicalRowIndices });
  }
  const presentedRowByLogicalRow = new Map(
    logicalRowIndices.map((row, index) => [row, index]),
  );
  const cells = Object.freeze(
    source.cells.flatMap((cell) => {
      const row = presentedRowByLogicalRow.get(cell.row);
      return row === undefined ? [] : [Object.freeze({ ...cell, row })];
    }),
  );
  return Object.freeze({
    logicalRowIndices,
    structure: Object.freeze({
      ...source,
      rowCount: logicalRowIndices.length,
      rowKeys: Object.freeze(
        logicalRowIndices.map((row) => source.rowKeys[row]!),
      ),
      rowHeights: Object.freeze(
        logicalRowIndices.map((row) => source.rowHeights[row]),
      ),
      rowBreakInside: Object.freeze(
        logicalRowIndices.map((row) => source.rowBreakInside[row]!),
      ),
      rowVisible: Object.freeze(
        logicalRowIndices.map((row) => source.rowVisible[row]!),
      ),
      mapCellKeys: Object.freeze(
        logicalRowIndices.map((row) => source.mapCellKeys[row]!),
      ),
      cells,
      simpleTable: cells.every(
        (cell) => cell.rowSpan === 1 && cell.columnSpan === 1,
      ),
    }),
  });
}
