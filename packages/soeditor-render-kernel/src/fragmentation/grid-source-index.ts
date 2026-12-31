import type { BlockGridCellLayout, BlockGridLayout } from "../layout/types.js";

interface GridRowSourceIndex {
  readonly activeCells: readonly BlockGridCellLayout[];
  readonly singleRowCells: readonly BlockGridCellLayout[];
  readonly spanningCells: readonly BlockGridCellLayout[];
  readonly endingSpans: readonly BlockGridCellLayout[];
}

interface GridSourceIndex {
  readonly rows: readonly GridRowSourceIndex[];
  readonly cellsByKey: ReadonlyMap<string, BlockGridCellLayout>;
  readonly spanningCells: readonly BlockGridCellLayout[];
  readonly forcedBreakBeforeRows: ReadonlySet<number>;
}

const indexes = new WeakMap<BlockGridLayout, GridSourceIndex>();

/**
 * Index one immutable source grid once. Entries retain the original cell
 * references only; text, paragraph resources and geometry are never copied.
 * The weak source owner also bounds the index's lifetime to the source layout.
 */
export function gridSourceIndex(grid: BlockGridLayout): GridSourceIndex {
  const cached = indexes.get(grid);
  if (cached !== undefined) return cached;
  const rows = Array.from({ length: grid.rowOffsets.length - 1 }, () => ({
    activeCells: [] as BlockGridCellLayout[],
    singleRowCells: [] as BlockGridCellLayout[],
    spanningCells: [] as BlockGridCellLayout[],
    endingSpans: [] as BlockGridCellLayout[],
  }));
  const cellsByKey = new Map<string, BlockGridCellLayout>();
  const spanningCells: BlockGridCellLayout[] = [];
  for (const cell of grid.cells) {
    // Match source-array lookup order while validation owns duplicate errors.
    if (!cellsByKey.has(cell.source.key)) cellsByKey.set(cell.source.key, cell);
    const end = cell.source.row + (cell.source.rowSpan ?? 1);
    const spanning = (cell.source.rowSpan ?? 1) > 1;
    if (spanning) spanningCells.push(cell);
    for (let row = cell.source.row; row < end; row += 1) {
      const owner = rows[row];
      if (owner === undefined) {
        throw new RangeError("Measured grid cell references a missing row");
      }
      owner.activeCells.push(cell);
      if (spanning) owner.spanningCells.push(cell);
      else owner.singleRowCells.push(cell);
      if (spanning && row + 1 === end) owner.endingSpans.push(cell);
    }
  }
  const index: GridSourceIndex = Object.freeze({
    rows: Object.freeze(
      rows.map((row) =>
        Object.freeze({
          activeCells: Object.freeze(row.activeCells),
          singleRowCells: Object.freeze(row.singleRowCells),
          spanningCells: Object.freeze(row.spanningCells),
          endingSpans: Object.freeze(row.endingSpans),
        }),
      ),
    ),
    cellsByKey,
    spanningCells: Object.freeze(spanningCells),
    forcedBreakBeforeRows: new Set(grid.forcedBreakBeforeRows ?? []),
  });
  indexes.set(grid, index);
  return index;
}
