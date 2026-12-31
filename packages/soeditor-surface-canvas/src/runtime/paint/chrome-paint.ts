import type {
  LayoutRect,
  GraphicsAffineTransform,
  CanvasCornerRadii,
  CanvasPaint,
  CanvasStroke,
  CanvasChromePaintOperation,
} from "@soeditor/render-kernel";
import {
  resolveCornerRadii,
  resolveStrokeGeometry,
  resolveShadowGeometry,
} from "./primitive-geometry.js";
import type { Canvas2DContext } from "../context.js";

const BOX_SHADOW_BLUR_OUTSET_FACTOR = 4;
const BOX_SHADOW_OUTSET_PADDING = 2;

export function paintCanvasChromeOperations(
  ctx: Canvas2DContext,
  operations: readonly CanvasChromePaintOperation[],
  logicalToDeviceTransform?: GraphicsAffineTransform,
): void {
  for (const operation of operations) {
    switch (operation.kind) {
      case "box-shadow":
        paintBoxShadow(ctx, operation, logicalToDeviceTransform);
        break;
      case "fill":
        withCanvasOpacity(ctx, operation.opacity, () => {
          ctx.fillStyle = resolveCanvasPaint(
            ctx,
            operation.paint,
            operation.rect,
          );
          fillBox(ctx, operation.rect, operation.borderRadius);
        });
        break;
      case "stroke":
        paintStroke(ctx, operation, logicalToDeviceTransform);
        break;
    }
  }
}

function paintStroke(
  ctx: Canvas2DContext,
  operation: Extract<CanvasChromePaintOperation, { readonly kind: "stroke" }>,
  logicalToDeviceTransform: GraphicsAffineTransform | undefined,
): void {
  const { rect, stroke, opacity } = operation;
  if (
    ctx.save !== undefined &&
    ctx.restore !== undefined &&
    ctx.beginPath !== undefined &&
    ctx.roundRect !== undefined &&
    ctx.stroke !== undefined &&
    ctx.strokeStyle !== undefined &&
    ctx.lineWidth !== undefined
  ) {
    withCanvasOpacity(ctx, opacity, () => {
      ctx.save!();
      try {
        const { strokeWidth, strokeRect, radii } = resolveStrokeGeometry(
          operation,
          logicalToDeviceTransform,
        );
        ctx.beginPath!();
        ctx.roundRect!(
          strokeRect.x,
          strokeRect.y,
          strokeRect.width,
          strokeRect.height,
          radii,
        );
        ctx.strokeStyle = resolveCanvasPaint(ctx, stroke.paint, rect);
        ctx.lineWidth = strokeWidth;
        configureCanvasStroke(
          ctx,
          strokeWidth === stroke.width
            ? stroke
            : Object.freeze({ ...stroke, width: strokeWidth }),
        );
        ctx.stroke!();
      } finally {
        ctx.restore!();
      }
    });
    return;
  }

  if (stroke.style !== undefined && stroke.style !== "solid") {
    throw new Error("Dashed Canvas chrome borders require path support");
  }
  if (stroke.paint.kind !== "solid") {
    throw new Error("Gradient Canvas chrome borders require path support");
  }
  const color = stroke.paint.color;
  withCanvasOpacity(ctx, opacity, () => {
    paintSolidBorderFallback(ctx, rect, color, stroke.width);
  });
}

function paintBoxShadow(
  ctx: Canvas2DContext,
  operation: Extract<
    CanvasChromePaintOperation,
    { readonly kind: "box-shadow" }
  >,
  transform?: GraphicsAffineTransform,
): void {
  if (
    ctx.save === undefined ||
    ctx.restore === undefined ||
    ctx.beginPath === undefined ||
    ctx.rect === undefined ||
    ctx.roundRect === undefined ||
    ctx.clip === undefined ||
    ctx.fill === undefined ||
    ctx.shadowColor === undefined ||
    ctx.shadowBlur === undefined ||
    ctx.shadowOffsetX === undefined ||
    ctx.shadowOffsetY === undefined
  ) {
    throw new Error("Canvas box shadows require path and shadow support");
  }
  const geometry = resolveShadowGeometry(operation);
  if (geometry === null) return;
  const { clipOut, caster } = geometry;
  const { offsetX, offsetY, blurRadius, color } = operation.shadow;
  const box = clipOut.rect;
  const source = caster.rect;
  const outset = boxShadowBlurOutset(blurRadius);
  const left = Math.min(box.x, source.x + offsetX - outset);
  const top = Math.min(box.y, source.y + offsetY - outset);
  const right = Math.max(
    box.x + box.width,
    source.x + source.width + offsetX + outset,
  );
  const bottom = Math.max(
    box.y + box.height,
    source.y + source.height + offsetY + outset,
  );
  withCanvasOpacity(ctx, operation.opacity, () => {
    ctx.save!();
    try {
      ctx.beginPath!();
      ctx.rect!(left, top, right - left, bottom - top);
      ctx.roundRect!(box.x, box.y, box.width, box.height, clipOut.radii);
      ctx.clip!("evenodd");
      let x = source.x + offsetX;
      const y = source.y + offsetY;
      ctx.shadowColor = "transparent";
      ctx.fillStyle = color;
      if (blurRadius > 0) {
        // Canvas2D shadow offsets ignore the CTM. Move the opaque source
        // outside the clip by an integral device distance and project it back.
        const sx = transform?.a ?? 1;
        const sy = transform?.d ?? 1;
        const shift = Math.ceil((x + source.width - left) * sx) + 2;
        x -= shift / sx;
        ctx.shadowOffsetX = shift;
        ctx.shadowOffsetY = 0;
        ctx.shadowBlur = blurRadius * Math.max(sx, sy);
        ctx.shadowColor = color;
        ctx.fillStyle = "#000000";
      }
      ctx.beginPath!();
      ctx.roundRect!(x, y, source.width, source.height, caster.radii);
      ctx.fill!();
    } finally {
      ctx.restore!();
    }
  });
}

export function resolveCanvasPaint(
  ctx: Canvas2DContext,
  paint: CanvasPaint,
  rect: LayoutRect,
): string | CanvasGradient {
  if (paint.kind === "solid") {
    return paint.color;
  }
  if (ctx.createLinearGradient === undefined) {
    throw new Error("Linear-gradient Canvas chrome requires gradient support");
  }
  const gradient = ctx.createLinearGradient(
    rect.x + rect.width * paint.from.x,
    rect.y + rect.height * paint.from.y,
    rect.x + rect.width * paint.to.x,
    rect.y + rect.height * paint.to.y,
  );
  for (const stop of paint.stops) {
    gradient.addColorStop(stop.offset, stop.color);
  }
  return gradient;
}

function fillBox(
  ctx: Canvas2DContext,
  rect: LayoutRect,
  borderRadius: number | CanvasCornerRadii,
): void {
  const radii = resolveCornerRadii(borderRadius, rect);
  if (
    radii.some((radius) => radius > 0) &&
    ctx.beginPath !== undefined &&
    ctx.roundRect !== undefined &&
    ctx.fill !== undefined
  ) {
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, radii);
    ctx.fill();
    return;
  }
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
}

export function configureCanvasStroke(
  ctx: Canvas2DContext,
  stroke: CanvasStroke,
): void {
  if (stroke.lineCap !== undefined) {
    if (ctx.lineCap === undefined) {
      throw new Error("Canvas stroke lineCap requires line-cap support");
    }
    ctx.lineCap = stroke.lineCap;
  }
  if (stroke.lineJoin !== undefined) {
    if (ctx.lineJoin === undefined) {
      throw new Error("Canvas stroke lineJoin requires line-join support");
    }
    ctx.lineJoin = stroke.lineJoin;
  }
  const style = stroke.style ?? "solid";
  if (style === "solid") {
    ctx.setLineDash?.([]);
    return;
  }
  if (ctx.setLineDash === undefined) {
    throw new Error("Dashed Canvas chrome borders require setLineDash");
  }
  if (style === "dashed") {
    ctx.setLineDash([stroke.width * 3, stroke.width * 2]);
    return;
  }
  ctx.setLineDash([0, stroke.width * 2]);
  if (stroke.lineCap === undefined && ctx.lineCap !== undefined) {
    ctx.lineCap = "round";
  }
}

function paintSolidBorderFallback(
  ctx: Canvas2DContext,
  rect: LayoutRect,
  color: string,
  width: number,
): void {
  const edge = Math.min(width, rect.width, rect.height);
  if (edge <= 0) {
    return;
  }
  ctx.fillStyle = color;
  ctx.fillRect(rect.x, rect.y, rect.width, edge);
  if (rect.height > edge) {
    ctx.fillRect(rect.x, rect.y + rect.height - edge, rect.width, edge);
  }
  ctx.fillRect(rect.x, rect.y, edge, rect.height);
  if (rect.width > edge) {
    ctx.fillRect(rect.x + rect.width - edge, rect.y, edge, rect.height);
  }
}

export function withCanvasOpacity(
  ctx: Canvas2DContext,
  opacity: number,
  paint: () => void,
): void {
  if (opacity === 1) {
    paint();
    return;
  }
  if (
    ctx.save === undefined ||
    ctx.restore === undefined ||
    ctx.globalAlpha === undefined
  ) {
    throw new Error("Canvas chrome opacity requires state-stack support");
  }
  ctx.save();
  try {
    ctx.globalAlpha *= opacity;
    paint();
  } finally {
    ctx.restore();
  }
}

function boxShadowBlurOutset(blurRadius: number): number {
  return blurRadius * BOX_SHADOW_BLUR_OUTSET_FACTOR + BOX_SHADOW_OUTSET_PADDING;
}
