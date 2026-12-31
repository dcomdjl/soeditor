/**
 * Engine-neutral block-grid selection rules.
 *
 * The DOM Surface gets these semantics from the official Lexical
 * TableObserver (`$fixRangeSelectionForSelectedTable`, `$handleArrowKey`,
 * `$adjustFocusInDirection`). Canvas has no table DOM, so the same rules are
 * written once here over accepted grid geometry; each Surface keeps event
 * transport and applies the result through Lexical.
 */

/** Source cell geometry: start row/column plus spans (official table map). */
export interface GridSelectionCell {
  readonly key: string;
  readonly row: number;
  readonly column: number;
  readonly rowSpan?: number;
  readonly columnSpan?: number;
}

export type GridSelectionDirection = "backward" | "forward" | "up" | "down";

export interface GridSelectionCellPair {
  readonly anchorCellKey: string;
  readonly focusCellKey: string;
}

/** One selectable grid cell enclosing a selection point, outermost first. */
export interface GridSelectionScope {
  readonly gridKey: string;
  readonly cellKey: string;
}

export type GridRangeNormalization =
  /** Plain text range: same cell, unrelated grids, or no grid at all. */
  | { readonly kind: "none" }
  /** Both endpoints in different cells of one grid: official TableSelection. */
  | ({
      readonly kind: "grid-selection";
      readonly gridKey: string;
    } & GridSelectionCellPair)
  /** Focus entered a grid the anchor is outside of: cover the whole grid. */
  | { readonly kind: "cover-focus-grid"; readonly gridKey: string }
  /** Focus left the anchor's grid: cover the whole anchor grid. */
  | { readonly kind: "cover-anchor-grid"; readonly gridKey: string };

/**
 * `$fixRangeSelectionForSelectedTable`: classify a RangeSelection whose
 * endpoints may sit in different grids or cells. Scopes are outermost first
 * and only list selectable grids.
 */
export function resolveGridRangeNormalization(
  anchor: readonly GridSelectionScope[],
  focus: readonly GridSelectionScope[],
): GridRangeNormalization {
  const anchorScope = anchor.at(-1);
  const focusScope = focus.at(-1);
  const isAncestorGrid = (
    gridKey: string,
    path: readonly GridSelectionScope[],
  ): boolean => path.slice(0, -1).some((scope) => scope.gridKey === gridKey);
  if (
    focusScope !== undefined &&
    (anchorScope === undefined || isAncestorGrid(anchorScope.gridKey, focus))
  ) {
    return Object.freeze({
      kind: "cover-focus-grid",
      gridKey: focusScope.gridKey,
    });
  }
  if (
    anchorScope !== undefined &&
    (focusScope === undefined || isAncestorGrid(focusScope.gridKey, anchor))
  ) {
    return Object.freeze({
      kind: "cover-anchor-grid",
      gridKey: anchorScope.gridKey,
    });
  }
  if (
    anchorScope !== undefined &&
    focusScope !== undefined &&
    anchorScope.gridKey === focusScope.gridKey &&
    anchorScope.cellKey !== focusScope.cellKey
  ) {
    return Object.freeze({
      kind: "grid-selection",
      gridKey: anchorScope.gridKey,
      anchorCellKey: anchorScope.cellKey,
      focusCellKey: focusScope.cellKey,
    });
  }
  return Object.freeze({ kind: "none" });
}

/**
 * `$findNextTableCell`: the next/previous cell in source order. Cells are
 * supplied in source (row-major Lexical) order.
 */
export function adjacentGridCell(
  cells: readonly GridSelectionCell[],
  cellKey: string,
  direction: "backward" | "forward",
): string | null {
  const index = cells.findIndex((cell) => cell.key === cellKey);
  if (index < 0) return null;
  return cells[index + (direction === "forward" ? 1 : -1)]?.key ?? null;
}

/** Top-left and bottom-right cells of the table map (whole-grid cover). */
export function gridCornerCells(
  cells: readonly GridSelectionCell[],
): Readonly<{ firstCellKey: string; lastCellKey: string }> | null {
  const map = gridCellMap(cells);
  const first = map[0]?.[0];
  const lastRow = map.at(-1);
  const last = lastRow?.at(-1);
  if (first === undefined || last === undefined) return null;
  return Object.freeze({ firstCellKey: first.key, lastCellKey: last.key });
}

/**
 * `$adjustFocusInDirection`: move a grid selection focus one cell in a
 * direction, keeping a rectangular shape over merged cells. Returns null when
 * the focus cannot move (the selection stays unchanged).
 */
export function adjustGridSelectionFocus(
  cells: readonly GridSelectionCell[],
  anchorCellKey: string,
  focusCellKey: string,
  direction: GridSelectionDirection,
): GridSelectionCellPair | null {
  const map = gridCellMap(cells);
  const anchor = cells.find((cell) => cell.key === anchorCellKey);
  const focus = cells.find((cell) => cell.key === focusCellKey);
  if (anchor === undefined || focus === undefined) return null;
  const rect = cellRectBoundary(map, anchor, focus);
  const spans = cellRectSpans(map, rect);
  const anchorCorner = resolveAnchorCorner(rect, anchor, focus);
  const [focusColumn, focusRow] = oppositeCorner(anchorCorner);
  let column = rect[focusColumn];
  let row = rect[focusRow];
  if (direction === "forward") {
    column += focusColumn === "maxColumn" ? 1 : spans.left;
  } else if (direction === "backward") {
    column -= focusColumn === "minColumn" ? 1 : spans.right;
  } else if (direction === "down") {
    row += focusRow === "maxRow" ? 1 : spans.top;
  } else {
    row -= focusRow === "minRow" ? 1 : spans.bottom;
  }
  const nextFocus = map[row]?.[column];
  if (nextFocus === undefined) return null;
  const nextRect = cellRectBoundary(map, anchor, nextFocus);
  const nextAnchorCorner = resolveAnchorCorner(nextRect, anchor, nextFocus);
  const finalAnchor = cellAtCorner(map, nextRect, nextAnchorCorner);
  const finalFocus = cellAtCorner(
    map,
    nextRect,
    oppositeCorner(nextAnchorCorner),
  );
  if (finalAnchor === undefined || finalFocus === undefined) return null;
  return Object.freeze({
    anchorCellKey: finalAnchor.key,
    focusCellKey: finalFocus.key,
  });
}

/**
 * Base endpoint kept by a Shift+click extension. Positions are comparable
 * document-order numbers. Directional platforms always keep the anchor; macOS
 * editing behavior (Blink/WebKit) keeps the endpoint farther from the click.
 */
export function resolvePointerExtensionBase(input: {
  readonly anchor: number;
  readonly focus: number;
  readonly target: number;
  readonly behavior: "mac" | "directional";
}): "anchor" | "focus" {
  const { anchor, focus, target } = input;
  if (input.behavior === "directional" || anchor === focus) return "anchor";
  const startIsAnchor = anchor < focus;
  const start = Math.min(anchor, focus);
  const end = Math.max(anchor, focus);
  const keepEnd =
    target < start
      ? true
      : target > end
        ? false
        : target - start <= end - target;
  return keepEnd === startIsAnchor ? "focus" : "anchor";
}

type Corner = readonly ["minColumn" | "maxColumn", "minRow" | "maxRow"];

interface CellRect {
  readonly minColumn: number;
  readonly maxColumn: number;
  readonly minRow: number;
  readonly maxRow: number;
}

function rowSpan(cell: GridSelectionCell): number {
  return Math.max(1, cell.rowSpan ?? 1);
}

function columnSpan(cell: GridSelectionCell): number {
  return Math.max(1, cell.columnSpan ?? 1);
}

function gridCellMap(
  cells: readonly GridSelectionCell[],
): readonly (readonly (GridSelectionCell | undefined)[])[] {
  const map: (GridSelectionCell | undefined)[][] = [];
  for (const cell of cells) {
    for (let row = cell.row; row < cell.row + rowSpan(cell); row += 1) {
      const cells = (map[row] ??= []);
      for (
        let column = cell.column;
        column < cell.column + columnSpan(cell);
        column += 1
      ) {
        cells[column] = cell;
      }
    }
  }
  return map;
}

function cellRectBoundary(
  map: readonly (readonly (GridSelectionCell | undefined)[])[],
  a: GridSelectionCell,
  b: GridSelectionCell,
): CellRect {
  let minColumn = Math.min(a.column, b.column);
  let minRow = Math.min(a.row, b.row);
  let maxColumn = Math.max(
    a.column + columnSpan(a) - 1,
    b.column + columnSpan(b) - 1,
  );
  let maxRow = Math.max(a.row + rowSpan(a) - 1, b.row + rowSpan(b) - 1);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of map) {
      for (const cell of row) {
        if (cell === undefined) continue;
        const endColumn = cell.column + columnSpan(cell) - 1;
        const endRow = cell.row + rowSpan(cell) - 1;
        if (
          cell.column <= maxColumn &&
          endColumn >= minColumn &&
          cell.row <= maxRow &&
          endRow >= minRow
        ) {
          const next = {
            minColumn: Math.min(minColumn, cell.column),
            maxColumn: Math.max(maxColumn, endColumn),
            minRow: Math.min(minRow, cell.row),
            maxRow: Math.max(maxRow, endRow),
          };
          if (
            next.minColumn !== minColumn ||
            next.maxColumn !== maxColumn ||
            next.minRow !== minRow ||
            next.maxRow !== maxRow
          ) {
            ({ minColumn, maxColumn, minRow, maxRow } = next);
            changed = true;
          }
        }
      }
    }
  }
  return { minColumn, maxColumn, minRow, maxRow };
}

function cellRectSpans(
  map: readonly (readonly (GridSelectionCell | undefined)[])[],
  rect: CellRect,
): { top: number; bottom: number; left: number; right: number } {
  let top = 1;
  let bottom = 1;
  let left = 1;
  let right = 1;
  for (let column = rect.minColumn; column <= rect.maxColumn; column += 1) {
    const topCell = map[rect.minRow]?.[column];
    const bottomCell = map[rect.maxRow]?.[column];
    if (topCell !== undefined) top = Math.max(top, rowSpan(topCell));
    if (bottomCell !== undefined)
      bottom = Math.max(bottom, rowSpan(bottomCell));
  }
  for (let row = rect.minRow; row <= rect.maxRow; row += 1) {
    const leftCell = map[row]?.[rect.minColumn];
    const rightCell = map[row]?.[rect.maxColumn];
    if (leftCell !== undefined) left = Math.max(left, columnSpan(leftCell));
    if (rightCell !== undefined) right = Math.max(right, columnSpan(rightCell));
  }
  return { top, bottom, left, right };
}

function cornerOf(rect: CellRect, cell: GridSelectionCell): Corner | null {
  const column =
    cell.column === rect.minColumn
      ? "minColumn"
      : cell.column + columnSpan(cell) - 1 === rect.maxColumn
        ? "maxColumn"
        : null;
  const row =
    cell.row === rect.minRow
      ? "minRow"
      : cell.row + rowSpan(cell) - 1 === rect.maxRow
        ? "maxRow"
        : null;
  return column === null || row === null ? null : [column, row];
}

function resolveAnchorCorner(
  rect: CellRect,
  anchor: GridSelectionCell,
  focus: GridSelectionCell,
): Corner {
  const anchorCorner = cornerOf(rect, anchor);
  if (anchorCorner !== null) return anchorCorner;
  const focusCorner = cornerOf(rect, focus);
  return focusCorner !== null
    ? oppositeCorner(focusCorner)
    : ["minColumn", "minRow"];
}

function oppositeCorner([column, row]: Corner): Corner {
  return [
    column === "minColumn" ? "maxColumn" : "minColumn",
    row === "minRow" ? "maxRow" : "minRow",
  ];
}

function cellAtCorner(
  map: readonly (readonly (GridSelectionCell | undefined)[])[],
  rect: CellRect,
  [column, row]: Corner,
): GridSelectionCell | undefined {
  return map[rect[row]]?.[rect[column]];
}
