import type { TableResizeAxis } from "./dom-geometry.js";

export interface TableResizeTrackGesture {
  readonly axis: TableResizeAxis;
  readonly trackIndex: number;
  readonly initialTrackSizes: readonly number[];
  readonly startCoordinate: number;
  readonly minimumSize: number;
}

/** Pure preview/commit size calculation shared by all DOM pointer events. */
export function resizeTrackSizesForPoint(
  session: TableResizeTrackGesture,
  clientX: number,
  clientY: number,
): readonly number[] {
  const coordinate = session.axis === "column" ? clientX : clientY;
  const sizes = [...session.initialTrackSizes];
  const initialSize = session.initialTrackSizes[session.trackIndex]!;
  const delta = coordinate - session.startCoordinate;
  const requestedSize =
    initialSize < session.minimumSize && delta <= 0
      ? initialSize
      : Math.max(session.minimumSize, initialSize + delta);
  sizes[session.trackIndex] = requestedSize;
  return Object.freeze(sizes);
}
