import type {
  ReadonlyLayoutRect,
  TableDomAxisSegment,
} from "../../presentation/dom/geometry.js";

export type TableResizeAxis = "column" | "row";

export interface TableResizeBoundary {
  readonly axis: TableResizeAxis;
  readonly trackIndex: number;
}

export interface ComparableTableResizeGeometry {
  readonly viewport: ReadonlyLayoutRect;
  readonly columns: readonly TableDomAxisSegment[];
  readonly rows: readonly TableDomAxisSegment[];
}

export function findNearestTableResizeBoundary(
  geometry: ComparableTableResizeGeometry,
  clientX: number,
  clientY: number,
  handleSize: number,
): TableResizeBoundary | null {
  const halfHandle = handleSize / 2;
  let best:
    | (TableResizeBoundary & {
        readonly distance: number;
      })
    | null = null;
  const consider = (
    current: typeof best,
    axis: TableResizeAxis,
    segment: TableDomAxisSegment,
    coordinate: number,
  ): typeof best => {
    const distance = Math.abs(coordinate - (segment.start + segment.size));
    if (
      distance < halfHandle &&
      (current === null || distance < current.distance)
    ) {
      return Object.freeze({
        axis,
        trackIndex: segment.index,
        distance,
      });
    }
    return current;
  };
  if (
    clientY >= geometry.viewport.top - halfHandle &&
    clientY <= geometry.viewport.bottom + halfHandle
  ) {
    for (const segment of geometry.columns) {
      best = consider(best, "column", segment, clientX);
    }
  }
  if (
    clientX >= geometry.viewport.left - halfHandle &&
    clientX <= geometry.viewport.right + halfHandle
  ) {
    for (const segment of geometry.rows) {
      best = consider(best, "row", segment, clientY);
    }
  }
  return best === null
    ? null
    : Object.freeze({ axis: best.axis, trackIndex: best.trackIndex });
}

export function pointInExpandedTableRect(
  x: number,
  y: number,
  rect: ReadonlyLayoutRect,
  expansion: number,
): boolean {
  return (
    x >= rect.left - expansion &&
    x <= rect.right + expansion &&
    y >= rect.top - expansion &&
    y <= rect.bottom + expansion
  );
}

export function equalTableResizeGeometry(
  left: ComparableTableResizeGeometry,
  right: ComparableTableResizeGeometry,
): boolean {
  return (
    equalRect(left.viewport, right.viewport) &&
    equalSegments(left.columns, right.columns) &&
    equalSegments(left.rows, right.rows)
  );
}

function equalRect(
  left: ReadonlyLayoutRect,
  right: ReadonlyLayoutRect,
): boolean {
  return (
    left.left === right.left &&
    left.top === right.top &&
    left.right === right.right &&
    left.bottom === right.bottom &&
    left.width === right.width &&
    left.height === right.height
  );
}

function equalSegments(
  left: readonly TableDomAxisSegment[],
  right: readonly TableDomAxisSegment[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (segment, index) =>
        segment.index === right[index]?.index &&
        segment.start === right[index]?.start &&
        segment.size === right[index]?.size,
    )
  );
}
