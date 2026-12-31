import type { LayoutRect } from "../shared/geometry.js";
import type { BlockLayout, FragmentedBoxPaintSlice } from "../layout/types.js";
import type { CanvasNonTextDisplayCommand } from "./target-display-list.js";

export interface CanvasCollapsedGridBorderCell {
  readonly cell: {
    readonly source: {
      readonly row: number;
      readonly column: number;
      readonly rowSpan?: number;
      readonly columnSpan?: number;
    };
    readonly fragmentPaint?: Pick<
      FragmentedBoxPaintSlice,
      "blockStart" | "blockEnd"
    >;
    readonly rect?: LayoutRect;
  };
  readonly color: string;
  readonly width?: number;
  readonly priority: number;
}

interface CanvasGridBorderEdge {
  readonly color: string;
  readonly width: number;
  readonly priority: number;
  readonly insideEnd?: boolean;
}

/** Reduce cell border ownership into one authoritative collapsed edge recipe. */
export function compileCollapsedGridBorders(
  columnOffsets: readonly number[],
  rowOffsets: readonly number[],
  originX: number,
  originY: number,
  borderCells: readonly CanvasCollapsedGridBorderCell[],
  commands: CanvasNonTextDisplayCommand[],
): void {
  const horizontalEdges = new Map<number, Map<number, CanvasGridBorderEdge>>();
  const verticalEdges = new Map<number, Map<number, CanvasGridBorderEdge>>();
  for (const { cell, color, priority, width = 1 } of borderCells) {
    const row = cell.source.row;
    const column = cell.source.column;
    const rowSpan = cell.source.rowSpan ?? 1;
    const columnSpan = cell.source.columnSpan ?? 1;
    const edge = Object.freeze({ color, width, priority });
    for (let track = column; track < column + columnSpan; track += 1) {
      // Source and synthetic edges enter one physical-coordinate reducer.
      // A repeated prefix and a continuation sharing a seam collapse once.
      if (cell.fragmentPaint?.blockStart !== "suppress") {
        const boundary =
          cell.fragmentPaint?.blockStart === "paint" && cell.rect !== undefined
            ? cell.rect.y - originY
            : rowOffsets[row]!;
        registerGridBorderEdge(horizontalEdges, boundary, track, edge);
      }
      if (cell.fragmentPaint?.blockEnd !== "suppress") {
        const boundary =
          cell.fragmentPaint?.blockEnd === "paint" && cell.rect !== undefined
            ? cell.rect.y + cell.rect.height - originY
            : rowOffsets[row + rowSpan]!;
        registerGridBorderEdge(
          horizontalEdges,
          boundary,
          track,
          Object.freeze({
            ...edge,
            insideEnd: cell.fragmentPaint?.blockEnd === "paint",
          }),
        );
      }
    }
    for (let track = row; track < row + rowSpan; track += 1) {
      registerGridBorderEdge(verticalEdges, column, track, edge);
      registerGridBorderEdge(verticalEdges, column + columnSpan, track, edge);
    }
  }
  compileGridBorderEdgeRuns(
    horizontalEdges,
    rowOffsets,
    columnOffsets,
    originY,
    originX,
    "horizontal",
    commands,
    true,
  );
  compileGridBorderEdgeRuns(
    verticalEdges,
    columnOffsets,
    rowOffsets,
    originX,
    originY,
    "vertical",
    commands,
  );
}

/** Resolve grid-local track origin from measured cell/source geometry. */
export function canvasBlockGridOrigin(
  block: BlockLayout,
): Readonly<{ x: number; y: number }> {
  const grid = block.grid;
  const firstCell = grid?.cells[0];
  if (grid === undefined || firstCell === undefined) {
    return Object.freeze({
      x: block.lines[0]?.x ?? block.box.marginBox.x,
      y: block.lines[0]?.y ?? block.box.marginBox.y,
    });
  }
  return Object.freeze({
    x: firstCell.rect.x - (grid.columnOffsets[firstCell.source.column] ?? 0),
    y: firstCell.rect.y - (grid.rowOffsets[firstCell.source.row] ?? 0),
  });
}

function registerGridBorderEdge(
  groups: Map<number, Map<number, CanvasGridBorderEdge>>,
  boundary: number,
  track: number,
  edge: CanvasGridBorderEdge,
): void {
  let segments = groups.get(boundary);
  if (segments === undefined) {
    segments = new Map();
    groups.set(boundary, segments);
  }
  const current = segments.get(track);
  if (current === undefined || edge.priority > current.priority) {
    segments.set(track, edge);
  }
}

function compileGridBorderEdgeRuns(
  groups: ReadonlyMap<number, ReadonlyMap<number, CanvasGridBorderEdge>>,
  boundaryOffsets: readonly number[],
  trackOffsets: readonly number[],
  boundaryOrigin: number,
  trackOrigin: number,
  orientation: "horizontal" | "vertical",
  commands: CanvasNonTextDisplayCommand[],
  physicalBoundaries = false,
): void {
  for (const [boundary, segments] of groups) {
    const sorted = [...segments].sort(
      ([leftTrack], [rightTrack]) => leftTrack - rightTrack,
    );
    let runStart = -1;
    let runEnd = -1;
    let runColor = "";
    let runWidth = 1;
    let runInsideEnd = false;
    const flush = (): void => {
      if (runStart < 0 || runWidth === 0) return;
      const trackStart = trackOrigin + trackOffsets[runStart]!;
      const trackEnd = trackOrigin + trackOffsets[runEnd]!;
      const coordinate = physicalBoundaries
        ? boundary
        : boundaryOffsets[boundary]!;
      const rawBoundary = boundaryOrigin + coordinate;
      // A fragment retains logical track indexes; absent tracks have zero
      // height. The final physical boundary can therefore precede the final
      // logical index in a continued grid.
      const paintedBoundary =
        coordinate === boundaryOffsets.at(-1) || runInsideEnd
          ? rawBoundary - runWidth
          : rawBoundary;
      pushFillRect(
        commands,
        orientation === "horizontal"
          ? Object.freeze({
              x: trackStart,
              y: paintedBoundary,
              width: Math.max(1, trackEnd - trackStart),
              height: runWidth,
            })
          : Object.freeze({
              x: paintedBoundary,
              y: trackStart,
              width: runWidth,
              height: Math.max(1, trackEnd - trackStart),
            }),
        runColor,
      );
    };
    for (const [track, edge] of sorted) {
      if (
        runStart >= 0 &&
        track === runEnd &&
        edge.color === runColor &&
        edge.width === runWidth &&
        (edge.insideEnd ?? false) === runInsideEnd
      ) {
        runEnd = track + 1;
        continue;
      }
      flush();
      runStart = track;
      runEnd = track + 1;
      runColor = edge.color;
      runWidth = edge.width;
      runInsideEnd = edge.insideEnd ?? false;
    }
    flush();
  }
}

function pushFillRect(
  commands: CanvasNonTextDisplayCommand[],
  rect: LayoutRect,
  color: string,
): void {
  commands.push(
    Object.freeze({
      kind: "fill-rect" as const,
      rasterAlignment: "device-pixel" as const,
      rect: Object.freeze({ ...rect }),
      color,
    }),
  );
}
