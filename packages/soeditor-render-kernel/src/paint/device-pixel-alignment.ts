import type { LayoutRect } from "../shared/geometry.js";
import type { GraphicsAffineTransform } from "../graphics/types.js";

const TRANSFORM_EPSILON = 1e-9;

export interface DevicePixelAlignedStrokeRect {
  /** Temporary outer paint box. It never replaces authoritative geometry. */
  readonly outerRect: LayoutRect;
  /** Temporary center-line box consumed by Canvas2D roundRect. */
  readonly strokeRect: LayoutRect;
  /** Logical width whose transformed width is an integer backing pixel count. */
  readonly strokeWidth: number;
}

export interface DevicePixelAlignedStrokePath {
  readonly strokeWidth: number;
  snapX(value: number): number;
  snapY(value: number): number;
}

/**
 * Materialize a logical rect onto backing-store pixel edges.
 *
 * This helper is deliberately paint-only. Callers must discard the returned
 * rect after one backend operation and retain the original display-list rect
 * for damage, clip, layout, scene, source mapping and hit testing.
 */
export function materializeDevicePixelAlignedFillRect(
  rect: LayoutRect,
  transform: GraphicsAffineTransform | undefined,
): LayoutRect | undefined {
  const axes = axisAlignedTransform(transform, true);
  if (axes === undefined) {
    return undefined;
  }
  const horizontal = snapDeviceRange(
    axes.xScale * rect.x + axes.xTranslate,
    axes.xScale * (rect.x + rect.width) + axes.xTranslate,
  );
  const vertical = snapDeviceRange(
    axes.yScale * rect.y + axes.yTranslate,
    axes.yScale * (rect.y + rect.height) + axes.yTranslate,
  );
  const x1 = (horizontal.start - axes.xTranslate) / axes.xScale;
  const x2 = (horizontal.end - axes.xTranslate) / axes.xScale;
  const y1 = (vertical.start - axes.yTranslate) / axes.yScale;
  const y2 = (vertical.end - axes.yTranslate) / axes.yScale;
  return Object.freeze({
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  });
}

/**
 * Snap a rect stroke only when the composed transform has one uniform,
 * axis-aligned scale. Non-uniform, rotated or sheared transforms intentionally
 * preserve the original Canvas2D path.
 */
export function materializeDevicePixelAlignedStrokeRect(
  rect: LayoutRect,
  logicalStrokeWidth: number,
  transform: GraphicsAffineTransform | undefined,
): DevicePixelAlignedStrokeRect | undefined {
  const axes = axisAlignedTransform(transform, true);
  if (
    axes === undefined ||
    !Number.isFinite(logicalStrokeWidth) ||
    logicalStrokeWidth <= 0
  ) {
    return undefined;
  }
  const scale = Math.abs(axes.xScale);
  const deviceStrokeWidth = Math.max(1, Math.round(logicalStrokeWidth * scale));
  const strokeWidth = deviceStrokeWidth / scale;
  const outerRect = materializeDevicePixelAlignedFillRect(rect, transform);
  if (outerRect === undefined) {
    return undefined;
  }
  const inset = strokeWidth / 2;
  return Object.freeze({
    outerRect,
    strokeRect: Object.freeze({
      x: outerRect.x + inset,
      y: outerRect.y + inset,
      width: Math.max(0, outerRect.width - strokeWidth),
      height: Math.max(0, outerRect.height - strokeWidth),
    }),
    strokeWidth,
  });
}

/** Materialize axis-aligned linear path centerlines; curves stay native. */
export function materializeDevicePixelAlignedStrokePath(
  logicalStrokeWidth: number,
  transform: GraphicsAffineTransform | undefined,
): DevicePixelAlignedStrokePath | undefined {
  const axes = axisAlignedTransform(transform, true);
  if (
    axes === undefined ||
    !Number.isFinite(logicalStrokeWidth) ||
    logicalStrokeWidth <= 0
  ) {
    return undefined;
  }
  const scale = Math.abs(axes.xScale);
  const deviceStrokeWidth = Math.max(1, Math.round(logicalStrokeWidth * scale));
  const strokeWidth = deviceStrokeWidth / scale;
  return Object.freeze({
    strokeWidth,
    snapX(value: number): number {
      return snapStrokeCenter(
        value,
        axes.xScale,
        axes.xTranslate,
        deviceStrokeWidth,
      );
    },
    snapY(value: number): number {
      return snapStrokeCenter(
        value,
        axes.yScale,
        axes.yTranslate,
        deviceStrokeWidth,
      );
    },
  });
}

function snapStrokeCenter(
  logical: number,
  scale: number,
  translate: number,
  deviceStrokeWidth: number,
): number {
  const device = scale * logical + translate;
  const snapped =
    Math.round(device - deviceStrokeWidth / 2) + deviceStrokeWidth / 2;
  return (snapped - translate) / scale;
}

function snapDeviceRange(
  deviceStart: number,
  deviceEnd: number,
): Readonly<{ start: number; end: number }> {
  const direction = deviceEnd >= deviceStart ? 1 : -1;
  const start = Math.round(deviceStart);
  let end = Math.round(deviceEnd);
  if (end === start && deviceEnd !== deviceStart) {
    end = start + direction;
  }
  return Object.freeze({ start, end });
}

function axisAlignedTransform(
  transform: GraphicsAffineTransform | undefined,
  requireUniformScale: boolean,
):
  | Readonly<{
      xScale: number;
      yScale: number;
      xTranslate: number;
      yTranslate: number;
    }>
  | undefined {
  if (
    transform === undefined ||
    !Number.isFinite(transform.a) ||
    !Number.isFinite(transform.b) ||
    !Number.isFinite(transform.c) ||
    !Number.isFinite(transform.d) ||
    !Number.isFinite(transform.e) ||
    !Number.isFinite(transform.f) ||
    Math.abs(transform.b) > TRANSFORM_EPSILON ||
    Math.abs(transform.c) > TRANSFORM_EPSILON ||
    Math.abs(transform.a) <= TRANSFORM_EPSILON ||
    Math.abs(transform.d) <= TRANSFORM_EPSILON ||
    (requireUniformScale &&
      Math.abs(Math.abs(transform.a) - Math.abs(transform.d)) >
        TRANSFORM_EPSILON)
  ) {
    return undefined;
  }
  return Object.freeze({
    xScale: transform.a,
    yScale: transform.d,
    xTranslate: transform.e,
    yTranslate: transform.f,
  });
}
