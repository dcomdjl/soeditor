import {
  materializeDevicePixelAlignedStrokeRect,
  type CanvasChromePaintOperation,
  type CanvasCornerRadii,
  type CanvasNonTextDisplayCommand,
  type CanvasStroke,
  type GraphicsAffineTransform,
  type LayoutRect,
} from "@soeditor/render-kernel";

/** Canvas2D and RasterSurface both take clockwise radii, starting at top left. */
export function resolveCornerRadii(
  value: number | CanvasCornerRadii | undefined,
  rect: LayoutRect,
  offset = 0,
): [number, number, number, number] {
  const max = Math.max(0, Math.min(rect.width, rect.height) / 2);
  const clamp = (r: number) =>
    r <= 0 ? 0 : Math.min(max, Math.max(0, r + offset));
  if (value === undefined) return [0, 0, 0, 0];
  if (typeof value === "number") {
    const radius = clamp(value);
    return [radius, radius, radius, radius];
  }
  return [
    clamp(value.topLeft),
    clamp(value.topRight),
    clamp(value.bottomRight),
    clamp(value.bottomLeft),
  ];
}

export function resolveShadowGeometry(
  operation: Extract<CanvasChromePaintOperation, { kind: "box-shadow" }>,
) {
  const spread = operation.shadow.spreadRadius ?? 0;
  const rect = {
    x: operation.rect.x - spread,
    y: operation.rect.y - spread,
    width: operation.rect.width + spread * 2,
    height: operation.rect.height + spread * 2,
  };
  if (rect.width <= 0 || rect.height <= 0) return null;
  const radii = resolveCornerRadii(operation.borderRadius, operation.rect);
  const max = Math.min(rect.width, rect.height) / 2;
  // CSS Backgrounds §6.1.1 preserves sharp corners as the spread grows.
  const expand = (radius: number) => {
    const delta =
      radius < spread ? spread * (1 + (radius / spread - 1) ** 3) : spread;
    return Math.min(max, Math.max(0, radius + delta));
  };
  const expanded: [number, number, number, number] = [
    expand(radii[0]),
    expand(radii[1]),
    expand(radii[2]),
    expand(radii[3]),
  ];
  return {
    clipOut: { rect: operation.rect, radii },
    caster: { rect, radii: expanded },
  };
}

function alignedStroke(
  rect: LayoutRect,
  stroke: CanvasStroke,
  transform?: GraphicsAffineTransform,
) {
  return stroke.rasterAlignment === "device-pixel"
    ? materializeDevicePixelAlignedStrokeRect(rect, stroke.width, transform)
    : undefined;
}

export function resolveStrokeGeometry(
  operation: Extract<CanvasChromePaintOperation, { kind: "stroke" }>,
  transform?: GraphicsAffineTransform,
) {
  const { rect, stroke, borderRadius } = operation;
  const aligned = alignedStroke(rect, stroke, transform);
  const strokeWidth = aligned?.strokeWidth ?? stroke.width;
  const inset = strokeWidth / 2;
  const strokeRect = aligned?.strokeRect ?? {
    x: rect.x + inset,
    y: rect.y + inset,
    width: Math.max(0, rect.width - strokeWidth),
    height: Math.max(0, rect.height - strokeWidth),
  };
  return {
    strokeWidth,
    strokeRect,
    radii: resolveCornerRadii(borderRadius, strokeRect, -inset),
  };
}

/** Draw square corners to the edge, with the same dash direction on both backends. */
export function resolveBorderSideGeometry(
  command: Extract<CanvasNonTextDisplayCommand, { kind: "box-border-side" }>,
  transform: GraphicsAffineTransform,
) {
  const { side, stroke } = command;
  const aligned = alignedStroke(command.rect, stroke, transform);
  const rect = aligned?.outerRect ?? command.rect;
  const strokeWidth = aligned?.strokeWidth ?? stroke.width;
  if (strokeWidth <= 0 || rect.width <= 0 || rect.height <= 0) return null;
  const [tl, tr, br, bl] = resolveCornerRadii(command.borderRadius, rect);
  const { x, y, width, height } = rect;
  const inset = strokeWidth / 2;
  if (side === "top" || side === "bottom") {
    const top = side === "top";
    const lineY = top ? y + inset : y + height - inset;
    return {
      rect,
      strokeWidth,
      x1: x + (top ? tl : bl),
      y1: lineY,
      x2: x + width - (top ? tr : br),
      y2: lineY,
    };
  }
  const left = side === "left";
  const lineX = left ? x + inset : x + width - inset;
  return {
    rect,
    strokeWidth,
    x1: lineX,
    y1: y + (left ? tl : tr),
    x2: lineX,
    y2: y + height - (left ? bl : br),
  };
}
