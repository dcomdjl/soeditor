import type { CanvasVectorPrimitive } from "../projection/types.js";
import type { LayoutRect } from "../shared/geometry.js";
import type { CanvasPaint } from "../style/types.js";

export interface CanvasVectorPaintOperation {
  readonly kind: "vector-primitive";
  readonly rect: LayoutRect;
  readonly primitive: CanvasVectorPrimitive;
}

export function compileCanvasVectorPaintOperations(
  rect: LayoutRect,
  primitives: readonly CanvasVectorPrimitive[],
): readonly CanvasVectorPaintOperation[] {
  if (rect.width <= 0 || rect.height <= 0) {
    return Object.freeze([]);
  }
  return Object.freeze(
    primitives.map((primitive) =>
      Object.freeze({
        kind: "vector-primitive" as const,
        rect: Object.freeze({ ...rect }),
        primitive: snapshotPrimitive(primitive),
      }),
    ),
  );
}

export function canvasVectorPaintBounds(
  rect: LayoutRect,
  primitives: readonly CanvasVectorPrimitive[],
): LayoutRect {
  const strokeOutset = primitives.reduce(
    (maximum, primitive) =>
      Math.max(maximum, (primitive.stroke?.width ?? 0) / 2),
    0,
  );
  return Object.freeze({
    x: rect.x - strokeOutset,
    y: rect.y - strokeOutset,
    width: rect.width + strokeOutset * 2,
    height: rect.height + strokeOutset * 2,
  });
}

function snapshotPrimitive(
  primitive: CanvasVectorPrimitive,
): CanvasVectorPrimitive {
  const fill =
    primitive.fill === undefined ? undefined : snapshotPaint(primitive.fill);
  const stroke =
    primitive.stroke === undefined
      ? undefined
      : Object.freeze({
          ...primitive.stroke,
          paint: snapshotPaint(primitive.stroke.paint),
        });
  return primitive.kind === "ellipse"
    ? Object.freeze({
        ...primitive,
        ...(fill === undefined ? {} : { fill }),
        ...(stroke === undefined ? {} : { stroke }),
      })
    : Object.freeze({
        ...primitive,
        commands: Object.freeze(
          primitive.commands.map((command) => Object.freeze({ ...command })),
        ),
        ...(fill === undefined ? {} : { fill }),
        ...(stroke === undefined ? {} : { stroke }),
      });
}

function snapshotPaint(paint: CanvasPaint): CanvasPaint {
  return paint.kind === "solid"
    ? Object.freeze({ ...paint })
    : Object.freeze({
        ...paint,
        from: Object.freeze({ ...paint.from }),
        to: Object.freeze({ ...paint.to }),
        stops: Object.freeze(
          paint.stops.map((stop) => Object.freeze({ ...stop })),
        ),
      });
}
