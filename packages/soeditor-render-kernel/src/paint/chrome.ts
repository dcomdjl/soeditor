import { type LayoutRect, freezeRect, unionRects } from "../shared/geometry.js";
import type {
  CanvasBoxShadow,
  CanvasChromeStyle,
  CanvasCornerRadii,
  CanvasPaint,
  CanvasStroke,
} from "../style/types.js";

const BOX_SHADOW_BLUR_OUTSET_FACTOR = 4;
const BOX_SHADOW_OUTSET_PADDING = 2;

export type CanvasChromePaintPhase = "background" | "foreground";

export type CanvasChromePaintOperation =
  | Readonly<{
      kind: "box-shadow";
      rect: LayoutRect;
      borderRadius: number | CanvasCornerRadii;
      shadow: CanvasBoxShadow;
      opacity: number;
    }>
  | Readonly<{
      kind: "fill";
      rect: LayoutRect;
      borderRadius: number | CanvasCornerRadii;
      paint: CanvasPaint;
      opacity: number;
    }>
  | Readonly<{
      kind: "stroke";
      rect: LayoutRect;
      borderRadius: number | CanvasCornerRadii;
      stroke: CanvasStroke;
      opacity: number;
    }>;

export function compileCanvasChromePaintOperations(
  rect: LayoutRect,
  style: CanvasChromeStyle | undefined,
  phase: CanvasChromePaintPhase,
): readonly CanvasChromePaintOperation[] {
  if (style === undefined || rect.width <= 0 || rect.height <= 0) {
    return Object.freeze([]);
  }
  const borderRadius = snapshotBorderRadius(style.borderRadius);
  const opacity = style.opacity ?? 1;
  const operations: CanvasChromePaintOperation[] = [];
  if (phase === "background") {
    for (const shadow of style.boxShadows ?? []) {
      operations.push(
        Object.freeze({
          kind: "box-shadow",
          rect: freezeRect(rect),
          borderRadius,
          shadow: Object.freeze({ ...shadow }),
          opacity,
        }),
      );
    }
    const background = style.background;
    if (background !== undefined) {
      operations.push(
        Object.freeze({
          kind: "fill",
          rect: freezeRect(rect),
          borderRadius,
          paint: snapshotPaint(background),
          opacity,
        }),
      );
    }
  } else {
    const border = style.border;
    if (border !== undefined && border.width > 0) {
      operations.push(
        Object.freeze({
          kind: "stroke",
          rect: freezeRect(rect),
          borderRadius,
          stroke: Object.freeze({
            ...border,
            paint: snapshotPaint(border.paint),
          }),
          opacity,
        }),
      );
    }
    for (const mark of style.textLineMarks ?? []) {
      const thickness = mark.thickness ?? 1;
      const gap = mark.gap ?? 1.5;
      const step = thickness + gap;
      const total = mark.count * thickness + (mark.count - 1) * gap;
      const startY =
        mark.position === "underline"
          ? rect.y + rect.height - 1
          : rect.y + rect.height * 0.52 - total / 2;
      const paint: CanvasPaint = Object.freeze({
        kind: "solid",
        color: mark.color,
      });
      for (let i = 0; i < mark.count; i += 1) {
        const y = startY + i * step;
        if (mark.style === "dashed") {
          const dash = 4;
          const dashGap = 2;
          for (let offset = 0; offset < rect.width; offset += dash + dashGap) {
            const width = Math.min(dash, rect.width - offset);
            if (width <= 0) break;
            operations.push(
              Object.freeze({
                kind: "fill",
                rect: freezeRect({
                  x: rect.x + offset,
                  y,
                  width,
                  height: thickness,
                }),
                borderRadius: 0,
                paint,
                opacity,
              }),
            );
          }
        } else {
          operations.push(
            Object.freeze({
              kind: "fill",
              rect: freezeRect({
                x: rect.x,
                y,
                width: rect.width,
                height: thickness,
              }),
              borderRadius: 0,
              paint,
              opacity,
            }),
          );
        }
      }
    }
  }
  return Object.freeze(operations);
}

export function canvasChromePaintBounds(
  rect: LayoutRect,
  style: CanvasChromeStyle | undefined,
): LayoutRect {
  return [
    ...compileCanvasChromePaintOperations(rect, style, "background"),
    ...compileCanvasChromePaintOperations(rect, style, "foreground"),
  ].reduce(
    (bounds, operation) =>
      unionRects(bounds, canvasChromePaintOperationBounds(operation)),
    freezeRect(rect),
  );
}

function snapshotBorderRadius(
  value: CanvasChromeStyle["borderRadius"],
): number | CanvasCornerRadii {
  if (value === undefined) {
    return 0;
  }
  return typeof value === "number" ? value : Object.freeze({ ...value });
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

function canvasChromePaintOperationBounds(
  operation: CanvasChromePaintOperation,
): LayoutRect {
  if (operation.kind !== "box-shadow") {
    return operation.rect;
  }
  const spread = operation.shadow.spreadRadius ?? 0;
  const sourceRect = Object.freeze({
    x: operation.rect.x - spread,
    y: operation.rect.y - spread,
    width: Math.max(0, operation.rect.width + spread * 2),
    height: Math.max(0, operation.rect.height + spread * 2),
  });
  if (sourceRect.width <= 0 || sourceRect.height <= 0) {
    return operation.rect;
  }
  const blurOutset = boxShadowBlurOutset(operation.shadow.blurRadius);
  return Object.freeze({
    x: sourceRect.x + operation.shadow.offsetX - blurOutset,
    y: sourceRect.y + operation.shadow.offsetY - blurOutset,
    width: sourceRect.width + blurOutset * 2,
    height: sourceRect.height + blurOutset * 2,
  });
}

function boxShadowBlurOutset(blurRadius: number): number {
  return blurRadius * BOX_SHADOW_BLUR_OUTSET_FACTOR + BOX_SHADOW_OUTSET_PADDING;
}
