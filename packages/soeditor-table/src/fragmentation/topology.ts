import { TableCellHeaderStates } from "@lexical/table";

import type { TableStructureSnapshot } from "../document/table-structure-snapshot.js";

export function countLeadingHeaderRows(
  structure: TableStructureSnapshot,
): number {
  const cellsByKey = new Map(
    structure.cells.map((cell) => [cell.key, cell] as const),
  );
  let count = 0;
  for (let row = 0; row < structure.rowCount; row += 1) {
    const mapRow = structure.mapCellKeys[row];
    if (
      mapRow === undefined ||
      mapRow.length === 0 ||
      !mapRow.every((cellKey) => {
        const cell = cellsByKey.get(cellKey);
        return (
          cell !== undefined &&
          (cell.headerState & TableCellHeaderStates.ROW) !== 0
        );
      })
    ) {
      break;
    }
    count += 1;
  }
  return count;
}
