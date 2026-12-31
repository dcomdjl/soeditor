import { materializeDevicePixelAlignedStrokePath } from "@soeditor/render-kernel";
import type {
  LayoutRect,
  GraphicsAffineTransform,
  CanvasPaint,
  CanvasStroke,
  CanvasVectorPathCommand,
  CanvasVectorPrimitive,
  CanvasVectorPaintOperation,
} from "@soeditor/render-kernel";
import type { Canvas2DContext } from "../context.js";
import {
  configureCanvasStroke,
  resolveCanvasPaint,
  withCanvasOpacity,
} from "./chrome-paint.js";

export function paintCanvasVectorOperations(
  ctx: Canvas2DContext,
  operations: readonly CanvasVectorPaintOperation[],
  logicalToDeviceTransform?: GraphicsAffineTransform,
): void {
  for (const operation of operations) {
    paintPrimitive(
      ctx,
      operation.rect,
      operation.primitive,
      logicalToDeviceTransform,
    );
  }
}

function paintPrimitive(
  ctx: Canvas2DContext,
  rect: LayoutRect,
  primitive: CanvasVectorPrimitive,
  logicalToDeviceTransform: GraphicsAffineTransform | undefined,
): void {
  requireVectorPathSupport(ctx, primitive);
  withCanvasOpacity(ctx, primitive.opacity ?? 1, () => {
    ctx.save!();
    try {
      ctx.beginPath!();
      const alignedStroke =
        primitive.kind === "path" &&
        primitive.fill === undefined &&
        primitive.stroke?.rasterAlignment === "device-pixel" &&
        isAxisAlignedLinearPath(primitive.commands)
          ? materializeDevicePixelAlignedStrokePath(
              primitive.stroke.width,
              logicalToDeviceTransform,
            )
          : undefined;
      if (primitive.kind === "ellipse") {
        ctx.ellipse!(
          rect.x + (primitive.x + primitive.width / 2) * rect.width,
          rect.y + (primitive.y + primitive.height / 2) * rect.height,
          (primitive.width * rect.width) / 2,
          (primitive.height * rect.height) / 2,
          0,
          0,
          Math.PI * 2,
        );
      } else {
        appendPath(ctx, rect, primitive.commands, alignedStroke);
      }
      paintCurrentPath(
        ctx,
        rect,
        primitive.fill,
        primitive.stroke,
        alignedStroke?.strokeWidth,
      );
    } finally {
      ctx.restore!();
    }
  });
}

function appendPath(
  ctx: Canvas2DContext,
  rect: LayoutRect,
  commands: readonly CanvasVectorPathCommand[],
  alignedStroke:
    ReturnType<typeof materializeDevicePixelAlignedStrokePath> | undefined,
): void {
  const x = (value: number): number => {
    const logical = rect.x + value * rect.width;
    return alignedStroke?.snapX(logical) ?? logical;
  };
  const y = (value: number): number => {
    const logical = rect.y + value * rect.height;
    return alignedStroke?.snapY(logical) ?? logical;
  };
  for (const command of commands) {
    switch (command.kind) {
      case "move-to":
        ctx.moveTo!(x(command.x), y(command.y));
        break;
      case "line-to":
        ctx.lineTo!(x(command.x), y(command.y));
        break;
      case "quadratic-curve-to":
        ctx.quadraticCurveTo!(
          x(command.controlX),
          y(command.controlY),
          x(command.x),
          y(command.y),
        );
        break;
      case "cubic-curve-to":
        ctx.bezierCurveTo!(
          x(command.control1X),
          y(command.control1Y),
          x(command.control2X),
          y(command.control2Y),
          x(command.x),
          y(command.y),
        );
        break;
      case "close":
        ctx.closePath!();
        break;
    }
  }
}

function paintCurrentPath(
  ctx: Canvas2DContext,
  rect: LayoutRect,
  fill: CanvasPaint | undefined,
  stroke: CanvasStroke | undefined,
  alignedStrokeWidth: number | undefined,
): void {
  if (fill !== undefined) {
    ctx.fillStyle = resolveCanvasPaint(ctx, fill, rect);
    ctx.fill!();
  }
  if (stroke !== undefined && stroke.width > 0) {
    ctx.strokeStyle = resolveCanvasPaint(ctx, stroke.paint, rect);
    ctx.lineWidth = alignedStrokeWidth ?? stroke.width;
    configureCanvasStroke(
      ctx,
      alignedStrokeWidth === undefined
        ? stroke
        : Object.freeze({ ...stroke, width: alignedStrokeWidth }),
    );
    ctx.stroke!();
  }
}

function isAxisAlignedLinearPath(
  commands: readonly CanvasVectorPathCommand[],
): boolean {
  let subpathStart: Readonly<{ x: number; y: number }> | undefined;
  let current: Readonly<{ x: number; y: number }> | undefined;
  for (const command of commands) {
    if (command.kind === "move-to") {
      current = Object.freeze({ x: command.x, y: command.y });
      subpathStart = current;
      continue;
    }
    if (
      command.kind === "quadratic-curve-to" ||
      command.kind === "cubic-curve-to"
    ) {
      return false;
    }
    const next = command.kind === "close" ? subpathStart : command;
    if (current === undefined || next === undefined) {
      return false;
    }
    if (current.x !== next.x && current.y !== next.y) {
      return false;
    }
    current = next;
  }
  return current !== undefined;
}

function requireVectorPathSupport(
  ctx: Canvas2DContext,
  primitive: CanvasVectorPrimitive,
): void {
  if (
    ctx.save === undefined ||
    ctx.restore === undefined ||
    ctx.beginPath === undefined
  ) {
    throw new Error(
      "Canvas vector paint requires path and state-stack support",
    );
  }
  if (primitive.fill !== undefined && ctx.fill === undefined) {
    throw new Error("Canvas vector fill requires path fill support");
  }
  if (
    primitive.stroke !== undefined &&
    (ctx.stroke === undefined ||
      ctx.strokeStyle === undefined ||
      ctx.lineWidth === undefined)
  ) {
    throw new Error("Canvas vector stroke requires path stroke support");
  }
  if (primitive.kind === "ellipse") {
    if (ctx.ellipse === undefined) {
      throw new Error("Canvas vector ellipse requires ellipse path support");
    }
    return;
  }
  for (const command of primitive.commands) {
    const supported =
      command.kind === "move-to"
        ? ctx.moveTo !== undefined
        : command.kind === "line-to"
          ? ctx.lineTo !== undefined
          : command.kind === "quadratic-curve-to"
            ? ctx.quadraticCurveTo !== undefined
            : command.kind === "cubic-curve-to"
              ? ctx.bezierCurveTo !== undefined
              : ctx.closePath !== undefined;
    if (!supported) {
      throw new Error(
        `Canvas vector path does not support ${command.kind} commands`,
      );
    }
  }
}
