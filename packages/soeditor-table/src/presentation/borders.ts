import type { NodeKey } from "lexical";

import type { TableBorderStyle } from "../document/border-style.js";
import type { TableStructureSnapshot } from "../document/table-structure-snapshot.js";
import type { TablePresentationPlan } from "./plan.js";

/** Border input of one cell after table defaults and hidden-row marking. */
export interface TableCellBorderInput extends TableBorderStyle {
  /** Stored or hidden-row borders outrank the table-wide default. */
  readonly priority: 0 | 1;
}

export type TableBorderEdge = TableBorderStyle;

/**
 * Surface-neutral collapsed border plan over the logical presentation grid.
 *
 * `horizontal[b][column]` is the winning line on row boundary `b`
 * (0..rowCount); `vertical[b][row]` the winner on column boundary `b`.
 * `null` means no cell edge lies on that segment (inside a merged cell).
 * Canvas sends the same `cells` input to the kernel collapsed-border
 * reducer; DOM paints `horizontal`/`vertical` directly. Both use one rule:
 * higher priority wins, ties keep the earlier cell in row-major order, and a
 * zero-width winner suppresses the line.
 */
export interface TableBorderPlan {
  readonly table: TableBorderStyle;
  readonly cells: ReadonlyMap<NodeKey, TableCellBorderInput>;
  readonly horizontal: readonly (readonly (TableBorderEdge | null)[])[];
  readonly vertical: readonly (readonly (TableBorderEdge | null)[])[];
}

export function compileTableBorderPlan(
  structure: TableStructureSnapshot,
  presentation: TablePresentationPlan,
): TableBorderPlan {
  const table = structure.border ?? presentation.grid.border;
  const cells = new Map<NodeKey, TableCellBorderInput>();
  const winners = {
    horizontal: boundaries(structure.rowCount, structure.columnCount),
    vertical: boundaries(structure.columnCount, structure.rowCount),
  };
  const register = (
    axis: "horizontal" | "vertical",
    boundary: number,
    track: number,
    input: TableCellBorderInput,
  ) => {
    const segments = winners[axis][boundary]!;
    const current = segments[track];
    if (current === null || input.priority > current!.priority)
      segments[track] = input;
  };
  for (const cell of structure.cells) {
    const input: TableCellBorderInput =
      structure.rowVisible[cell.row] === false
        ? Object.freeze({
            color: presentation.hiddenRow.borderColor,
            width: cell.border?.width ?? table.width,
            priority: 1,
          })
        : cell.border !== null
          ? Object.freeze({ ...cell.border, priority: 1 })
          : Object.freeze({ ...table, priority: 0 });
    cells.set(cell.key, input);
    const columnEnd = cell.column + cell.columnSpan;
    const rowEnd = cell.row + cell.rowSpan;
    for (let column = cell.column; column < columnEnd; column += 1) {
      register("horizontal", cell.row, column, input);
      register("horizontal", rowEnd, column, input);
    }
    for (let row = cell.row; row < rowEnd; row += 1) {
      register("vertical", cell.column, row, input);
      register("vertical", columnEnd, row, input);
    }
  }
  return Object.freeze({
    table,
    cells,
    horizontal: toEdges(winners.horizontal),
    vertical: toEdges(winners.vertical),
  });
}

function boundaries(
  boundaryCount: number,
  trackCount: number,
): (TableCellBorderInput | null)[][] {
  return Array.from({ length: boundaryCount + 1 }, () =>
    Array.from({ length: trackCount }, () => null),
  );
}

function toEdges(
  rows: readonly (readonly (TableCellBorderInput | null)[])[],
): readonly (readonly (TableBorderEdge | null)[])[] {
  return Object.freeze(
    rows.map((row) =>
      Object.freeze(
        row.map((input) =>
          input === null
            ? null
            : Object.freeze({ color: input.color, width: input.width }),
        ),
      ),
    ),
  );
}
