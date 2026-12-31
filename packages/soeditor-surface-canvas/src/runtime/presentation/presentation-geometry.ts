import type { LayoutRect } from "@soeditor/render-kernel";

export function intersectPresentationRects(
  left: LayoutRect,
  right: LayoutRect,
): LayoutRect | null {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const endX = Math.min(left.x + left.width, right.x + right.width);
  const endY = Math.min(left.y + left.height, right.y + right.height);
  return endX > x && endY > y
    ? Object.freeze({ x, y, width: endX - x, height: endY - y })
    : null;
}

export function presentationRectsEqual(
  left: LayoutRect,
  right: LayoutRect,
): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}

export function optionalPresentationRectsEqual(
  left: LayoutRect | undefined,
  right: LayoutRect | undefined,
): boolean {
  return left === undefined || right === undefined
    ? left === right
    : presentationRectsEqual(left, right);
}

export function presentationRectsOverlap(
  left: LayoutRect,
  right: LayoutRect,
): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  );
}
