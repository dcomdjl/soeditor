import type {
  LayoutRect,
  CanvasBlockGridControlAxis,
  CanvasBlockGridControlsConfig,
  BlockGridCellLayout,
  BlockLayout,
} from "@soeditor/render-kernel";
import type { BlockGridControlsFocusView } from "../selection/selection-types.js";

export interface BlockGridControlSegmentGeometry {
  readonly kind: "segment";
  readonly axis: CanvasBlockGridControlAxis;
  readonly index: number;
  readonly cellKey: string;
  readonly rect: LayoutRect;
  readonly active: boolean;
}

export interface BlockGridControlAppendGeometry {
  readonly kind: "append";
  readonly axis: CanvasBlockGridControlAxis;
  readonly rect: LayoutRect;
}

export interface BlockGridControlsGeometry {
  readonly gridKey: string;
  readonly config: CanvasBlockGridControlsConfig;
  readonly columnRail: LayoutRect;
  readonly rowRail: LayoutRect;
  readonly segments: readonly BlockGridControlSegmentGeometry[];
  readonly appendButtons: readonly BlockGridControlAppendGeometry[];
}

export interface DeriveBlockGridControlsGeometryOptions {
  /**
   * Visible source-space content slice. It only determines which grid tracks
   * own controls for the selected visual placement; it is not a chrome bound.
   */
  readonly contentClipRect?: LayoutRect;
  /**
   * Source-space area in which transient controls may be mounted. A paginated
   * placement can therefore expose page margin for chrome without claiming
   * that margin as grid source coverage.
   */
  readonly chromeClipRect?: LayoutRect;
  /** Readonly keeps focus rails but omits append buttons. */
  readonly editable?: boolean;
  /**
   * Append capabilities for this visual placement. Omitted means both axes
   * when editable; pagination may expose row append only on the terminal
   * placement while retaining column append on every fragment. A requested
   * edge button that cannot fit the chrome area is omitted without
   * suppressing or shrinking the remaining rails for that hidden button.
   */
  readonly appendAxes?: readonly CanvasBlockGridControlAxis[];
}

/**
 * Derive the single authoritative source-space geometry used by paint and hit.
 * The primitive knows only grid tracks/cells; it does not know Table semantics.
 */
export function deriveBlockGridControlsGeometry(
  block: BlockLayout,
  focus: BlockGridControlsFocusView,
  options: DeriveBlockGridControlsGeometryOptions = {},
): BlockGridControlsGeometry | null {
  const grid = block.grid;
  const config = grid?.controls;
  if (
    grid === undefined ||
    config === undefined ||
    block.key !== focus.gridKey
  ) {
    return null;
  }
  const origin = blockGridOrigin(block);
  const gridRect = Object.freeze({
    x: origin.x,
    y: origin.y,
    width: grid.width,
    height: grid.height,
  });
  const visibleGrid = intersectRect(
    gridRect,
    options.contentClipRect ?? gridRect,
  );
  if (visibleGrid === null) {
    return null;
  }
  const requestedAppendAxes = new Set<CanvasBlockGridControlAxis>(
    options.editable === false
      ? []
      : (options.appendAxes ?? (["column", "row"] as const)),
  );
  const visible = constrainVisibleGridInlineForChrome(
    visibleGrid,
    options.chromeClipRect,
    config,
    requestedAppendAxes,
  );
  if (visible === null) {
    return null;
  }
  const columnRail = Object.freeze({
    x: visible.x,
    y: visible.y - config.railGap - config.railSize,
    width: visible.width,
    height: config.railSize,
  });
  const rowRail = Object.freeze({
    x: visible.x + visible.width + config.railGap,
    y: visible.y,
    width: config.railSize,
    height: visible.height,
  });
  if (
    options.chromeClipRect !== undefined &&
    (!containsRect(options.chromeClipRect, columnRail) ||
      !containsRect(options.chromeClipRect, rowRail))
  ) {
    return null;
  }
  const segments: BlockGridControlSegmentGeometry[] = [];
  for (let column = 0; column < grid.columnOffsets.length - 1; column += 1) {
    const start = Math.max(visible.x, origin.x + grid.columnOffsets[column]!);
    const end = Math.min(
      visible.x + visible.width,
      origin.x + grid.columnOffsets[column + 1]!,
    );
    const cell = cellAt(grid.cells, focus.row, column);
    if (end > start && cell !== undefined) {
      segments.push(
        Object.freeze({
          kind: "segment" as const,
          axis: "column" as const,
          index: column,
          cellKey: cell.source.key,
          rect: Object.freeze({
            x: start,
            y: columnRail.y,
            width: end - start,
            height: columnRail.height,
          }),
          active:
            column >= focus.column && column < focus.column + focus.columnSpan,
        }),
      );
    }
  }
  for (let row = 0; row < grid.rowOffsets.length - 1; row += 1) {
    const start = Math.max(visible.y, origin.y + grid.rowOffsets[row]!);
    const end = Math.min(
      visible.y + visible.height,
      origin.y + grid.rowOffsets[row + 1]!,
    );
    const cell = cellAt(grid.cells, row, focus.column);
    if (end > start && cell !== undefined) {
      segments.push(
        Object.freeze({
          kind: "segment" as const,
          axis: "row" as const,
          index: row,
          cellKey: cell.source.key,
          rect: Object.freeze({
            x: rowRail.x,
            y: start,
            width: rowRail.width,
            height: end - start,
          }),
          active: row >= focus.row && row < focus.row + focus.rowSpan,
        }),
      );
    }
  }
  const appendButtons: BlockGridControlAppendGeometry[] = [];
  if (requestedAppendAxes.size > 0) {
    const offset = (config.railSize - config.addButtonSize) / 2;
    if (requestedAppendAxes.has("column")) {
      const rect = Object.freeze({
        x: rowRail.x + offset,
        y: columnRail.y + offset,
        width: config.addButtonSize,
        height: config.addButtonSize,
      });
      if (
        options.chromeClipRect === undefined ||
        containsRect(options.chromeClipRect, rect)
      ) {
        appendButtons.push(
          Object.freeze({
            kind: "append" as const,
            axis: "column" as const,
            rect,
          }),
        );
      }
    }
    if (requestedAppendAxes.has("row")) {
      const rect = Object.freeze({
        x: rowRail.x + offset,
        y: visible.y + visible.height + config.railGap,
        width: config.addButtonSize,
        height: config.addButtonSize,
      });
      const sourceEdgeRect = Object.freeze({
        ...rect,
        x: visibleGrid.x + visibleGrid.width + config.railGap + offset,
      });
      if (
        options.chromeClipRect === undefined ||
        (containsRect(options.chromeClipRect, rect) &&
          containsRect(options.chromeClipRect, sourceEdgeRect))
      ) {
        appendButtons.push(
          Object.freeze({
            kind: "append" as const,
            axis: "row" as const,
            rect,
          }),
        );
      }
    }
  }
  return Object.freeze({
    gridKey: focus.gridKey,
    config,
    columnRail,
    rowRail,
    segments: Object.freeze(segments),
    appendButtons: Object.freeze(appendButtons),
  });
}

/**
 * A horizontally scrolled viewport may keep a compact edge control surface
 * visible. This limits only transient control coverage on the inline axis; it
 * never changes placement source ownership or moves the top rail down into
 * grid content.
 */
function constrainVisibleGridInlineForChrome(
  visible: LayoutRect,
  chromeClipRect: LayoutRect | undefined,
  config: CanvasBlockGridControlsConfig,
  requestedAppendAxes: ReadonlySet<CanvasBlockGridControlAxis>,
): LayoutRect | null {
  if (chromeClipRect === undefined) {
    return visible;
  }
  const buttonCrossExtent = (config.railSize + config.addButtonSize) / 2;
  const startX = Math.max(visible.x, chromeClipRect.x);
  const endX = Math.min(
    visible.x + visible.width,
    chromeClipRect.x +
      chromeClipRect.width -
      config.railGap -
      (requestedAppendAxes.size > 0 ? buttonCrossExtent : config.railSize),
  );
  return endX > startX
    ? Object.freeze({
        x: startX,
        y: visible.y,
        width: endX - startX,
        height: visible.height,
      })
    : null;
}

function blockGridOrigin(
  block: BlockLayout,
): Readonly<{ x: number; y: number }> {
  const grid = block.grid!;
  const first = grid.cells[0];
  return Object.freeze({
    x:
      first === undefined
        ? block.box.marginBox.x
        : first.rect.x - (grid.columnOffsets[first.source.column] ?? 0),
    y:
      first === undefined
        ? block.box.marginBox.y
        : first.rect.y - (grid.rowOffsets[first.source.row] ?? 0),
  });
}

function cellAt(
  cells: readonly BlockGridCellLayout[],
  row: number,
  column: number,
): BlockGridCellLayout | undefined {
  return cells.find((cell) => {
    const rowSpan = cell.source.rowSpan ?? 1;
    const columnSpan = cell.source.columnSpan ?? 1;
    return (
      row >= cell.source.row &&
      row < cell.source.row + rowSpan &&
      column >= cell.source.column &&
      column < cell.source.column + columnSpan
    );
  });
}

function intersectRect(left: LayoutRect, right: LayoutRect): LayoutRect | null {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const endX = Math.min(left.x + left.width, right.x + right.width);
  const endY = Math.min(left.y + left.height, right.y + right.height);
  return endX > x && endY > y
    ? Object.freeze({ x, y, width: endX - x, height: endY - y })
    : null;
}

function containsRect(outer: LayoutRect, inner: LayoutRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
