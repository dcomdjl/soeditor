import type {
  CanvasBlockGridCell,
  CanvasBlockGridColumnSizing,
  CanvasCommandToken,
  CanvasBlockGridControlsConfig,
  CanvasBlockGridInteractionStyle,
  CanvasBlockGridResizeConfig,
  CanvasBlockGridSelectionPayload,
} from "../projection/types.js";
import { stackBlocks } from "./stack-blocks.js";
import { translateBlockLayout } from "./translate-layout.js";
import type {
  LayoutOptions,
  UnpositionedBlock,
  UnpositionedBlockGridLayout,
} from "./types.js";

export interface BlockGridCellIntrinsicSource {
  readonly source: CanvasBlockGridCell;
  readonly intrinsicBlocks: readonly UnpositionedBlock[];
}

export interface BlockGridIntrinsicSource {
  readonly columnWidths: readonly number[];
  readonly inlineOverflow?: "scroll";
  readonly columnSizing?: CanvasBlockGridColumnSizing;
  /** Structural minimum already resolved before descendant paragraphs shape. */
  readonly minimumInlineSize?: number;
  readonly minimumRowHeights: readonly number[];
  readonly cells: readonly BlockGridCellIntrinsicSource[];
  readonly cellPadding: number;
  readonly lineHeight: number;
  readonly borderColor?: string;
  readonly borderWidth?: number;
  readonly selectionCommand?: CanvasCommandToken<CanvasBlockGridSelectionPayload>;
  readonly controls?: CanvasBlockGridControlsConfig;
  readonly resize?: CanvasBlockGridResizeConfig;
  readonly interactionStyle?: CanvasBlockGridInteractionStyle;
  readonly forcedBreakBeforeRows?: UnpositionedBlockGridLayout["forcedBreakBeforeRows"];
  readonly rowFragmentation?: UnpositionedBlockGridLayout["rowFragmentation"];
  readonly continuationPrefixRows?: UnpositionedBlockGridLayout["continuationPrefixRows"];
}

/** The only layout options a grid reads; retained for draft relayout. */
export type BlockGridLayoutOptions = Pick<
  LayoutOptions,
  "contentWidth" | "blockGap" | "textStyle" | "paragraphStyle"
>;

export interface BlockGridColumnWidthConstraint {
  readonly source: Pick<CanvasBlockGridCell, "column" | "columnSpan">;
  readonly minimumContentWidth: number;
}

/**
 * Resolve preferred tracks against product-neutral structural minimums before
 * any cell paragraph is shaped. Callers may derive the minimum from projection
 * or from an already-built intrinsic block tree, but text itself never widens a
 * track here.
 */
export function resolveBlockGridColumnWidths(input: {
  readonly columnWidths: readonly number[];
  readonly columnSizing?: CanvasBlockGridColumnSizing;
  readonly availableInlineSize?: number;
  readonly cellPadding: number;
  readonly cells: readonly BlockGridColumnWidthConstraint[];
}): readonly number[] {
  const columnWidths = resolvePreferredColumnWidths(input);
  const orderedCells = [...input.cells].sort(
    (left, right) =>
      (left.source.columnSpan ?? 1) - (right.source.columnSpan ?? 1),
  );
  for (const cell of orderedCells) {
    if (cell.minimumContentWidth <= 0) {
      continue;
    }
    const columnSpan = cell.source.columnSpan ?? 1;
    const start = cell.source.column;
    const end = start + columnSpan;
    const currentWidth = columnWidths
      .slice(start, end)
      .reduce((total, width) => total + width, 0);
    const requiredWidth = cell.minimumContentWidth + input.cellPadding * 2;
    const deficit = requiredWidth - currentWidth;
    if (deficit <= 0) {
      continue;
    }
    const perColumn = deficit / columnSpan;
    for (let column = start; column < end; column += 1) {
      columnWidths[column] = columnWidths[column]! + perColumn;
    }
  }
  return Object.freeze(columnWidths);
}

/** Derive a local, disposable grid while retaining every cell's real blocks. */
export function layoutUnpositionedBlockGrid(
  source: BlockGridIntrinsicSource,
  options: BlockGridLayoutOptions,
): UnpositionedBlockGridLayout {
  const columnWidths = resolveGridColumnWidths(source, options.contentWidth);
  const columnOffsets = prefixOffsets(columnWidths);
  const measuredCells = source.cells.map((cell) => {
    const columnSpan = cell.source.columnSpan ?? 1;
    const width =
      columnOffsets[cell.source.column + columnSpan]! -
      columnOffsets[cell.source.column]!;
    const layout = stackBlocks(cell.intrinsicBlocks, {
      contentWidth: Math.max(0, width - source.cellPadding * 2),
      padding: source.cellPadding,
      lineHeight: source.lineHeight,
      blockGap: options.blockGap,
      textStyle: options.textStyle,
      ...(options.paragraphStyle === undefined
        ? {}
        : { paragraphStyle: options.paragraphStyle }),
    });
    return Object.freeze({ ...cell, width, layout });
  });

  const rowHeights = [...source.minimumRowHeights];
  for (const cell of measuredCells) {
    if ((cell.source.rowSpan ?? 1) === 1) {
      rowHeights[cell.source.row] = Math.max(
        rowHeights[cell.source.row]!,
        cell.layout.height,
      );
    }
  }
  for (const cell of [...measuredCells].sort(
    (left, right) => (left.source.rowSpan ?? 1) - (right.source.rowSpan ?? 1),
  )) {
    const rowSpan = cell.source.rowSpan ?? 1;
    if (rowSpan === 1) {
      continue;
    }
    const start = cell.source.row;
    const current = rowHeights
      .slice(start, start + rowSpan)
      .reduce((total, value) => total + value, 0);
    const deficit = cell.layout.height - current;
    if (deficit <= 0) {
      continue;
    }
    const perRow = deficit / rowSpan;
    for (let row = start; row < start + rowSpan; row += 1) {
      rowHeights[row] = rowHeights[row]! + perRow;
    }
  }

  const rowOffsets = prefixOffsets(rowHeights);
  const cells = measuredCells.map((cell) => {
    const rowSpan = cell.source.rowSpan ?? 1;
    const x = columnOffsets[cell.source.column]!;
    const y = rowOffsets[cell.source.row]!;
    const height =
      rowOffsets[cell.source.row + rowSpan]! - rowOffsets[cell.source.row]!;
    const verticalSpace = Math.max(0, height - cell.layout.height);
    const verticalOffset =
      cell.source.verticalAlign === "center"
        ? verticalSpace / 2
        : cell.source.verticalAlign === "end"
          ? verticalSpace
          : 0;
    return Object.freeze({
      source: cell.source,
      rect: Object.freeze({ x, y, width: cell.width, height }),
      contentRect: insetRect(
        { x, y, width: cell.width, height },
        source.cellPadding,
      ),
      intrinsicBlocks: cell.intrinsicBlocks,
      blocks: Object.freeze(
        cell.layout.blocks.map((block) =>
          translateBlockLayout(block, x, y + verticalOffset),
        ),
      ),
    });
  });

  return Object.freeze({
    width: columnOffsets.at(-1) ?? 0,
    ...(source.inlineOverflow === undefined
      ? {}
      : {
          inlineViewportWidth: Math.min(
            options.contentWidth,
            columnOffsets.at(-1) ?? 0,
          ),
        }),
    minimumInlineSize: source.minimumInlineSize ?? columnOffsets.at(-1) ?? 0,
    height: rowOffsets.at(-1) ?? 0,
    columnWidths,
    minimumRowHeights: source.minimumRowHeights,
    ...(source.rowFragmentation === undefined
      ? {}
      : { rowFragmentation: source.rowFragmentation }),
    ...(source.continuationPrefixRows === undefined
      ? {}
      : { continuationPrefixRows: source.continuationPrefixRows }),
    columnOffsets,
    rowOffsets,
    cells: Object.freeze(cells),
    cellPadding: source.cellPadding,
    lineHeight: source.lineHeight,
    ...(source.borderColor === undefined
      ? {}
      : { borderColor: source.borderColor }),
    ...(source.borderWidth === undefined
      ? {}
      : { borderWidth: source.borderWidth }),
    ...(source.selectionCommand === undefined
      ? {}
      : { selectionCommand: source.selectionCommand }),
    ...(source.controls === undefined ? {} : { controls: source.controls }),
    ...(source.resize === undefined ? {} : { resize: source.resize }),
    ...(source.interactionStyle === undefined
      ? {}
      : { interactionStyle: source.interactionStyle }),
    ...(source.forcedBreakBeforeRows === undefined
      ? {}
      : { forcedBreakBeforeRows: source.forcedBreakBeforeRows }),
    relayoutInput: Object.freeze({
      source,
      options: Object.freeze({
        contentWidth: options.contentWidth,
        blockGap: options.blockGap,
        textStyle: options.textStyle,
        ...(options.paragraphStyle === undefined
          ? {}
          : { paragraphStyle: options.paragraphStyle }),
      }),
    }),
  });
}

/**
 * Re-run {@link layoutUnpositionedBlockGrid} with replacement cell blocks,
 * reusing every other input of the original call so callers never mirror the
 * grid input contract.
 */
export function relayoutUnpositionedBlockGrid(
  grid: UnpositionedBlockGridLayout,
  cells: readonly BlockGridCellIntrinsicSource[],
): UnpositionedBlockGridLayout {
  const input = grid.relayoutInput;
  if (input === undefined) {
    throw new Error(
      "Block grid relayout requires a grid produced by layoutUnpositionedBlockGrid",
    );
  }
  return layoutUnpositionedBlockGrid({ ...input.source, cells }, input.options);
}

function resolvePreferredColumnWidths(input: {
  readonly columnWidths: readonly number[];
  readonly columnSizing?: CanvasBlockGridColumnSizing;
  readonly availableInlineSize?: number;
}): number[] {
  const preferred = [...input.columnWidths];
  const sizing = input.columnSizing;
  if (sizing === undefined || input.availableInlineSize === undefined) {
    return preferred;
  }
  if (
    sizing.mode !== "fit-available" ||
    !Number.isFinite(sizing.minimumWidth) ||
    sizing.minimumWidth <= 0 ||
    !Number.isFinite(input.availableInlineSize) ||
    input.availableInlineSize < 0
  ) {
    throw new RangeError("Invalid block-grid column sizing input");
  }

  const minimumTotal = sizing.minimumWidth * preferred.length;
  const target = Math.max(input.availableInlineSize, minimumTotal);
  if (target === minimumTotal) {
    return Array.from({ length: preferred.length }, () => sizing.minimumWidth);
  }

  const remaining = new Set(preferred.map((_, index) => index));
  const resolved = Array.from({ length: preferred.length }, () => 0);
  let remainingTarget = target;
  while (remaining.size > 0) {
    const preferredTotal = Array.from(remaining).reduce(
      (total, index) => total + preferred[index]!,
      0,
    );
    const belowMinimum = Array.from(remaining).filter((index) => {
      const proportional =
        preferredTotal === 0
          ? remainingTarget / remaining.size
          : (remainingTarget * preferred[index]!) / preferredTotal;
      return proportional < sizing.minimumWidth;
    });
    if (belowMinimum.length === 0) {
      for (const index of remaining) {
        resolved[index] =
          preferredTotal === 0
            ? remainingTarget / remaining.size
            : (remainingTarget * preferred[index]!) / preferredTotal;
      }
      break;
    }
    for (const index of belowMinimum) {
      resolved[index] = sizing.minimumWidth;
      remaining.delete(index);
      remainingTarget -= sizing.minimumWidth;
    }
  }
  return resolved;
}

/**
 * Grid track declarations are preferred sizes. A nested structural grid is
 * not text-wrap content, so its complete inline extent must fit inside the
 * enclosing cell instead of painting across adjacent tracks.
 */
function resolveGridColumnWidths(
  source: BlockGridIntrinsicSource,
  availableInlineSize: number,
): readonly number[] {
  return resolveBlockGridColumnWidths({
    columnWidths: source.columnWidths,
    ...(source.columnSizing === undefined
      ? {}
      : { columnSizing: source.columnSizing }),
    availableInlineSize,
    cellPadding: source.cellPadding,
    cells: source.cells.map((cell) =>
      Object.freeze({
        source: cell.source,
        minimumContentWidth: minimumStructuralGridInlineSize(
          cell.intrinsicBlocks,
        ),
      }),
    ),
  });
}

function minimumStructuralGridInlineSize(
  blocks: readonly UnpositionedBlock[],
): number {
  return blocks.reduce((minimum, block) => {
    const grid = block.grid;
    if (grid === undefined) {
      return minimum;
    }
    const horizontalBoxInsets = Math.max(
      0,
      block.box.marginBox.width - block.box.contentBox.width,
    );
    return Math.max(
      minimum,
      (block.indent ?? 0) + horizontalBoxInsets + grid.minimumInlineSize,
    );
  }, 0);
}

function prefixOffsets(values: readonly number[]): readonly number[] {
  const offsets = [0];
  for (const value of values) {
    offsets.push(offsets.at(-1)! + value);
  }
  return Object.freeze(offsets);
}

function insetRect(
  rect: Readonly<{ x: number; y: number; width: number; height: number }>,
  inset: number,
) {
  return Object.freeze({
    x: rect.x + inset,
    y: rect.y + inset,
    width: Math.max(0, rect.width - inset * 2),
    height: Math.max(0, rect.height - inset * 2),
  });
}
