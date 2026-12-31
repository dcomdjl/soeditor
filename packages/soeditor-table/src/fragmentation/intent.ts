import type { TableStructureSnapshot } from "../document/table-structure-snapshot.js";
import { countLeadingHeaderRows } from "./topology.js";
import type {
  TableFragmentationIntent,
  TableRepeatedHeaderRows,
} from "./types.js";

export type {
  TableCellFragmentationIntent,
  TableFragmentationCellIntent,
  TableFragmentationIntent,
  TableRepeatedHeaderRows,
} from "./types.js";

const TABLE_CELL_FRAGMENTATION = Object.freeze({
  breakInside: "auto" as const,
  minimumStartUnits: 1,
  minimumEndUnits: 1,
  fragmentEdges: Object.freeze({
    blockStart: "paint" as const,
    blockEnd: "paint" as const,
  }),
});

/**
 * Compile the only Table-owned pagination payload consumed by Canvas.
 *
 * Cells are parallel content flows. Row policy and repeated-prefix intent are
 * independent of header styling; the Kernel owns complete-unit consumption,
 * nested grid continuation and fragment-local alignment.
 */
export function createTableFragmentationIntent(
  structure: TableStructureSnapshot,
  repeatedHeaderRows: TableRepeatedHeaderRows = "none",
): TableFragmentationIntent {
  const leadingHeaderRowCount =
    repeatedHeaderRows === "repeat-leading"
      ? countLeadingHeaderRows(structure)
      : 0;
  return Object.freeze({
    rowFragmentation: Object.freeze(
      structure.rowBreakInside.map((breakInside) =>
        Object.freeze({ breakInside }),
      ),
    ),
    ...(leadingHeaderRowCount > 0
      ? {
          continuationPrefixRows: Object.freeze({
            startRow: 0,
            endRow: leadingHeaderRowCount,
          }),
        }
      : {}),
    cells: Object.freeze(
      structure.cells.map((cell) =>
        Object.freeze({
          key: cell.key,
          row: cell.row,
          column: cell.column,
          rowSpan: cell.rowSpan,
          columnSpan: cell.columnSpan,
          fragmentation: TABLE_CELL_FRAGMENTATION,
        }),
      ),
    ),
  });
}
