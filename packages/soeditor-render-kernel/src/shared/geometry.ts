/** Shared geometry primitives used by surfaces (CSS/document pixels). */

export interface LayoutPoint {
  readonly x: number;
  readonly y: number;
}

export interface LayoutRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Tolerance for comparing layout coordinates (CSS px) and source offsets. */
export const GEOMETRY_EPSILON = 0.001;

/** Frozen copy of the four rect fields (extra properties are dropped). */
export function freezeRect(rect: LayoutRect): LayoutRect {
  return Object.freeze({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
  });
}

export function translateRect(
  rect: LayoutRect,
  dx: number,
  dy: number,
): LayoutRect {
  return Object.freeze({
    x: rect.x + dx,
    y: rect.y + dy,
    width: rect.width,
    height: rect.height,
  });
}

/** Frozen bounding box of two rects. */
export function unionRects(left: LayoutRect, right: LayoutRect): LayoutRect {
  const x = Math.min(left.x, right.x);
  const y = Math.min(left.y, right.y);
  return Object.freeze({
    x,
    y,
    width: Math.max(left.x + left.width, right.x + right.width) - x,
    height: Math.max(left.y + left.height, right.y + right.height) - y,
  });
}

/** Strict overlap test: rects that only share an edge do not intersect. */
export function rectsIntersect(left: LayoutRect, right: LayoutRect): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  );
}

/** Inclusive point-in-rect test (edges count as inside). */
export function pointInRect(x: number, y: number, rect: LayoutRect): boolean {
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  );
}
