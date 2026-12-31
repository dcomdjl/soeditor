import {
  materializeDevicePixelAlignedFillRect,
  computeImageRects,
  roundedRectPathCommands,
  materializeDevicePixelAlignedStrokePath,
  parseCanvasColor,
} from "@soeditor/render-kernel";
import type {
  CanvasChromePaintOperation,
  CanvasNonTextDisplayCommand,
  CanvasPaint,
  CanvasPrimitiveDisplayList,
  CanvasStroke,
  CanvasTargetBackgroundDisplayCommand,
  CanvasTargetDisplayList,
  CanvasTargetDisplayOrigin,
  CanvasVectorPathCommand,
  CanvasVectorPrimitive,
  GraphicsAffineTransform,
  GraphicsColor,
  GraphicsPaintSpec,
  GraphicsPathCommand,
  GraphicsRect,
  GraphicsStrokeSpec,
  LayoutRect,
  RasterSurface,
  VectorSurface,
} from "@soeditor/render-kernel";
import type { ResolvedCanvasImage as BrowserResolvedCanvasImage } from "../image-cache.js";

import { paintParagraphRasterCommands } from "./paragraph-raster-pass.js";
import {
  resolveCornerRadii,
  resolveStrokeGeometry,
  resolveShadowGeometry,
  resolveBorderSideGeometry,
} from "./primitive-geometry.js";

export interface ExecuteRasterSurfaceDisplayListOptions {
  readonly isOriginCurrent?: (origin: CanvasTargetDisplayOrigin) => boolean;
  readonly imageFallbackKeys?: ReadonlySet<string> | undefined;
  readonly imagesByFallbackKey?:
    ReadonlyMap<string, BrowserResolvedCanvasImage | null> | undefined;
  readonly onImagePaintFailure?: ((fallbackKey: string) => void) | undefined;
}

/**
 * True when a `RasterSurface` implements the non-text primitive methods
 * required to paint a complete target display list without a Canvas2D
 * intermediary layer.
 */
export function supportsUnifiedRasterSurfaceExecution(
  surface: RasterSurface | VectorSurface,
): boolean {
  return (
    typeof surface.fillRect === "function" &&
    typeof surface.strokeRect === "function" &&
    typeof surface.drawLine === "function" &&
    typeof surface.fillRoundedRect === "function" &&
    typeof surface.strokeRoundedRect === "function" &&
    typeof surface.clipRoundedRect === "function" &&
    typeof surface.drawPath === "function" &&
    typeof surface.drawBoxShadow === "function" &&
    typeof surface.drawImageSource === "function"
  );
}

/**
 * Execute a Kernel-compiled `CanvasTargetDisplayList` directly on a single
 * graphics target. Raster and vector outputs share all transforms and passes.
 */
export function executeCanvasTargetDisplayListOnSurface(
  displayList: CanvasTargetDisplayList,
  surface: RasterSurface | VectorSurface,
  options: ExecuteRasterSurfaceDisplayListOptions = {},
): boolean {
  if (!supportsUnifiedRasterSurfaceExecution(surface)) {
    return false;
  }
  const isCurrent = options.isOriginCurrent;
  if (isCurrent !== undefined && !isCurrent(displayList.origin)) {
    return false;
  }
  for (const command of displayList.commands) {
    if (isCurrent !== undefined && !isCurrent(displayList.origin)) {
      return false;
    }
    if (command.kind === "target-background") {
      executeBackgroundOnSurface(surface, command);
    } else if (command.kind === "target-foreground") {
      surface.save();
      try {
        surface.concat({
          a: command.scale,
          b: 0,
          c: 0,
          d: command.scale,
          e: 0,
          f: 0,
        });
        if (command.damage !== undefined && command.damage.length > 0) {
          surface.clipRect(unionDamageBounds(command.damage));
        }
        for (const item of command.decorations) {
          const color = resolveGraphicsColor(item.color, item.opacity ?? 1);
          if (color !== null) {
            surface.fillRect!(item.rect, color);
          }
        }
      } finally {
        surface.restore();
      }
    } else if (command.kind === "canvas-primitives") {
      executePrimitivesOnSurface(
        surface,
        command.displayList,
        options.imagesByFallbackKey,
        options.onImagePaintFailure,
      );
    } else if (command.kind === "paragraph") {
      paintParagraphRasterCommands(
        surface,
        command.displayList,
        options.imageFallbackKeys,
      );
    }
  }
  if (isCurrent !== undefined && !isCurrent(displayList.origin)) {
    return false;
  }
  surface.flush();
  return true;
}

function unionDamageBounds(bands: readonly LayoutRect[]): GraphicsRect {
  let minX = bands[0]!.x;
  let minY = bands[0]!.y;
  let maxX = bands[0]!.x + bands[0]!.width;
  let maxY = bands[0]!.y + bands[0]!.height;
  for (let index = 1; index < bands.length; index += 1) {
    const band = bands[index]!;
    minX = Math.min(minX, band.x);
    minY = Math.min(minY, band.y);
    maxX = Math.max(maxX, band.x + band.width);
    maxY = Math.max(maxY, band.y + band.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function executeBackgroundOnSurface(
  surface: RasterSurface | VectorSurface,
  command: CanvasTargetBackgroundDisplayCommand,
): void {
  surface.save();
  try {
    surface.concat({
      a: command.scale,
      b: 0,
      c: 0,
      d: command.scale,
      e: 0,
      f: 0,
    });
    const bands = command.damage ?? [
      {
        x: 0,
        y: 0,
        width: command.width + 1,
        height: command.height + 1,
      },
    ];
    const bgColor = resolveGraphicsColor(command.background, 1);
    for (const band of bands) {
      if (bgColor !== null) {
        surface.fillRect!(band, bgColor);
      }
    }
    const damageClip =
      command.damage !== undefined && command.damage.length > 0
        ? unionDamageBounds(command.damage)
        : undefined;
    if (command.decorations !== undefined) {
      surface.save();
      try {
        if (damageClip !== undefined) surface.clipRect(damageClip);
        for (const item of command.decorations) {
          if (item.layer === "foreground") continue;
          const color = resolveGraphicsColor(item.color, item.opacity ?? 1);
          if (color !== null) {
            surface.fillRect!(item.rect, color);
          }
        }
      } finally {
        surface.restore();
      }
    }
    if (command.border !== undefined) {
      const borderColor = resolveGraphicsColor(command.border.color, 1);
      if (borderColor !== null && command.border.width > 0) {
        surface.save();
        try {
          if (damageClip !== undefined) surface.clipRect(damageClip);
          const bw = command.border.width;
          surface.strokeRect!(
            {
              x: command.border.rect.x + bw / 2,
              y: command.border.rect.y + bw / 2,
              width: Math.max(0, command.border.rect.width - bw),
              height: Math.max(0, command.border.rect.height - bw),
            },
            borderColor,
            bw,
          );
        } finally {
          surface.restore();
        }
      }
    }
  } finally {
    surface.restore();
  }
}

function executePrimitivesOnSurface(
  surface: RasterSurface | VectorSurface,
  displayList: CanvasPrimitiveDisplayList,
  imagesByFallbackKey:
    ReadonlyMap<string, BrowserResolvedCanvasImage | null> | undefined,
  onImagePaintFailure: ((fallbackKey: string) => void) | undefined,
): void {
  const scale = displayList.scale;
  const targetToDevice: GraphicsAffineTransform = {
    a: scale,
    b: 0,
    c: 0,
    d: scale,
    e: 0,
    f: 0,
  };
  const matrix = displayList.sourceToTargetMatrix;
  const logicalToDevice: GraphicsAffineTransform =
    matrix === undefined
      ? targetToDevice
      : {
          a: matrix.a * scale,
          b: matrix.b * scale,
          c: matrix.c * scale,
          d: matrix.d * scale,
          e: matrix.e * scale,
          f: matrix.f * scale,
        };

  for (const command of displayList.commands) {
    const alignedFillRect =
      command.kind === "fill-rect" && command.rasterAlignment === "device-pixel"
        ? materializeDevicePixelAlignedFillRect(command.rect, logicalToDevice)
        : undefined;
    const aligned = alignedFillRect !== undefined;

    surface.save();
    try {
      if (displayList.targetClip !== undefined) {
        surface.concat(targetToDevice);
        const targetClip = aligned
          ? (materializeDevicePixelAlignedFillRect(
              displayList.targetClip,
              targetToDevice,
            ) ?? displayList.targetClip)
          : displayList.targetClip;
        surface.clipRect(targetClip);
        if (matrix !== undefined) {
          surface.concat(matrix);
        }
      } else {
        surface.concat(logicalToDevice);
      }
      if (command.contentClip !== undefined) {
        const contentClip = aligned
          ? (materializeDevicePixelAlignedFillRect(
              command.contentClip,
              logicalToDevice,
            ) ?? command.contentClip)
          : command.contentClip;
        surface.clipRect(contentClip);
      }
      executeNonTextCommandOnSurface(
        surface,
        command,
        logicalToDevice,
        alignedFillRect,
        imagesByFallbackKey,
        onImagePaintFailure,
      );
    } finally {
      surface.restore();
    }
  }
}

function executeNonTextCommandOnSurface(
  surface: RasterSurface | VectorSurface,
  command: CanvasNonTextDisplayCommand,
  logicalToDevice: GraphicsAffineTransform,
  alignedFillRect: LayoutRect | undefined,
  imagesByFallbackKey:
    ReadonlyMap<string, BrowserResolvedCanvasImage | null> | undefined,
  onImagePaintFailure: ((fallbackKey: string) => void) | undefined,
): void {
  if (command.kind === "fill-rect") {
    const color = resolveGraphicsColor(command.color, 1);
    if (color !== null) {
      surface.fillRect!(alignedFillRect ?? command.rect, color);
    }
    return;
  }
  if (command.kind === "chrome") {
    executeChromeOperationOnSurface(
      surface,
      command.operation,
      logicalToDevice,
    );
    return;
  }
  if (command.kind === "vector") {
    executeVectorPrimitiveOnSurface(
      surface,
      command.operation.rect,
      command.operation.primitive,
      logicalToDevice,
    );
    return;
  }
  if (command.kind === "box-border-side") {
    executeBoxBorderSideOnSurface(surface, command, logicalToDevice);
    return;
  }
  const radii = resolveCornerRadii(command.borderRadius, command.rect);
  const hasRadius = radii.some((r) => r > 0);
  if (hasRadius) surface.save();
  try {
    if (hasRadius) {
      surface.clipRoundedRect!(command.rect, radii);
    }
    if ("drawGlyphRun" in surface) {
      surface.drawImageSource(command.src, command.rect, command.fit);
      return;
    }
    const image = imagesByFallbackKey?.get(command.fallbackKey);
    if (!image) return;
    const geometry = computeImageRects(
      image.naturalWidth,
      image.naturalHeight,
      command.rect,
      command.fit,
    );
    if (!surface.drawImageSource!(image.source, geometry.src, geometry.dst)) {
      onImagePaintFailure?.(command.fallbackKey);
    }
  } finally {
    if (hasRadius) surface.restore();
  }
}

function executeChromeOperationOnSurface(
  surface: RasterSurface | VectorSurface,
  operation: CanvasChromePaintOperation,
  logicalToDevice: GraphicsAffineTransform,
): void {
  if (operation.kind === "box-shadow") {
    const geometry = resolveShadowGeometry(operation);
    if (geometry === null) return;
    const color = resolveGraphicsColor(
      operation.shadow.color,
      operation.opacity,
    );
    if (color === null) return;
    surface.drawBoxShadow!({
      ...geometry,
      color,
      offsetX: operation.shadow.offsetX,
      offsetY: operation.shadow.offsetY,
      blurRadius: operation.shadow.blurRadius,
    });
    return;
  }

  if (operation.kind === "fill") {
    const paint = resolveGraphicsPaint(
      operation.paint,
      operation.rect,
      operation.opacity,
    );
    if (paint === null) return;
    const radii = resolveCornerRadii(operation.borderRadius, operation.rect);
    if (paint.kind === "solid") {
      if (radii.some((r) => r > 0)) {
        surface.fillRoundedRect!(operation.rect, radii, paint.color);
      } else {
        surface.fillRect!(operation.rect, paint.color);
      }
      return;
    }
    surface.drawPath!(roundedRectPathCommands(operation.rect, radii), paint);
    return;
  }

  // stroke
  const { rect, stroke, opacity } = operation;
  const { strokeWidth, strokeRect, radii } = resolveStrokeGeometry(
    operation,
    logicalToDevice,
  );
  if (strokeWidth <= 0) return;
  const strokeSpec = resolveGraphicsStroke(stroke, strokeWidth, rect, opacity);
  if (strokeSpec === null) return;
  if (
    strokeSpec.paint.kind === "solid" &&
    strokeSpec.dash === undefined &&
    strokeSpec.lineCap === undefined &&
    strokeSpec.lineJoin === undefined
  ) {
    if (radii.some((r) => r > 0)) {
      surface.strokeRoundedRect!(
        strokeRect,
        radii,
        strokeSpec.paint.color,
        strokeWidth,
      );
    } else {
      surface.strokeRect!(strokeRect, strokeSpec.paint.color, strokeWidth);
    }
    return;
  }
  surface.drawPath!(
    roundedRectPathCommands(strokeRect, radii),
    undefined,
    strokeSpec,
  );
}

function executeVectorPrimitiveOnSurface(
  surface: RasterSurface | VectorSurface,
  rect: LayoutRect,
  primitive: CanvasVectorPrimitive,
  logicalToDevice: GraphicsAffineTransform,
): void {
  const opacity = primitive.opacity ?? 1;
  const alignedStroke =
    primitive.kind === "path" &&
    primitive.fill === undefined &&
    primitive.stroke?.rasterAlignment === "device-pixel" &&
    isAxisAlignedLinearPath(primitive.commands)
      ? materializeDevicePixelAlignedStrokePath(
          primitive.stroke.width,
          logicalToDevice,
        )
      : undefined;
  const fillSpec =
    primitive.fill === undefined
      ? undefined
      : (resolveGraphicsPaint(primitive.fill, rect, opacity) ?? undefined);
  const strokeSpec =
    primitive.stroke === undefined || primitive.stroke.width <= 0
      ? undefined
      : (resolveGraphicsStroke(
          primitive.stroke,
          alignedStroke?.strokeWidth ?? primitive.stroke.width,
          rect,
          opacity,
        ) ?? undefined);
  if (fillSpec === undefined && strokeSpec === undefined) return;

  if (primitive.kind === "ellipse") {
    const oval: GraphicsRect = {
      x: rect.x + primitive.x * rect.width,
      y: rect.y + primitive.y * rect.height,
      width: primitive.width * rect.width,
      height: primitive.height * rect.height,
    };
    surface.drawPath!([{ kind: "oval", rect: oval }], fillSpec, strokeSpec);
    return;
  }

  const mapX = (value: number): number => {
    const logical = rect.x + value * rect.width;
    return alignedStroke?.snapX(logical) ?? logical;
  };
  const mapY = (value: number): number => {
    const logical = rect.y + value * rect.height;
    return alignedStroke?.snapY(logical) ?? logical;
  };
  const commands: GraphicsPathCommand[] = primitive.commands.map((cmd) => {
    switch (cmd.kind) {
      case "move-to":
        return { kind: "move-to", x: mapX(cmd.x), y: mapY(cmd.y) };
      case "line-to":
        return { kind: "line-to", x: mapX(cmd.x), y: mapY(cmd.y) };
      case "quadratic-curve-to":
        return {
          kind: "quad-to",
          cx: mapX(cmd.controlX),
          cy: mapY(cmd.controlY),
          x: mapX(cmd.x),
          y: mapY(cmd.y),
        };
      case "cubic-curve-to":
        return {
          kind: "cubic-to",
          c1x: mapX(cmd.control1X),
          c1y: mapY(cmd.control1Y),
          c2x: mapX(cmd.control2X),
          c2y: mapY(cmd.control2Y),
          x: mapX(cmd.x),
          y: mapY(cmd.y),
        };
      case "close":
        return { kind: "close" };
    }
  });
  surface.drawPath!(commands, fillSpec, strokeSpec);
}

function executeBoxBorderSideOnSurface(
  surface: RasterSurface | VectorSurface,
  command: Extract<CanvasNonTextDisplayCommand, { kind: "box-border-side" }>,
  logicalToDevice: GraphicsAffineTransform,
): void {
  const edge = resolveBorderSideGeometry(command, logicalToDevice);
  if (edge === null) return;
  const { rect, strokeWidth } = edge;
  const { stroke } = command;
  const strokeSpec = resolveGraphicsStroke(
    stroke,
    strokeWidth,
    rect,
    command.opacity,
  );
  if (strokeSpec === null) return;
  if (
    strokeSpec.paint.kind === "solid" &&
    strokeSpec.dash === undefined &&
    strokeSpec.lineCap === undefined &&
    strokeSpec.lineJoin === undefined
  ) {
    surface.drawLine!(
      edge.x1,
      edge.y1,
      edge.x2,
      edge.y2,
      strokeSpec.paint.color,
      strokeWidth,
    );
    return;
  }
  surface.drawPath!(
    [
      { kind: "move-to", x: edge.x1, y: edge.y1 },
      { kind: "line-to", x: edge.x2, y: edge.y2 },
    ],
    undefined,
    strokeSpec,
  );
}

function resolveGraphicsPaint(
  paint: CanvasPaint,
  rect: LayoutRect,
  opacity: number,
): GraphicsPaintSpec | null {
  if (paint.kind === "solid") {
    const color = resolveGraphicsColor(paint.color, opacity);
    return color === null ? null : { kind: "solid", color };
  }
  const stops: Array<{
    readonly offset: number;
    readonly color: GraphicsColor;
  }> = [];
  for (const stop of paint.stops) {
    const color = resolveGraphicsColor(stop.color, opacity);
    if (color === null) return null;
    stops.push({ offset: stop.offset, color });
  }
  return {
    kind: "linear-gradient",
    gradient: {
      x1: rect.x + rect.width * paint.from.x,
      y1: rect.y + rect.height * paint.from.y,
      x2: rect.x + rect.width * paint.to.x,
      y2: rect.y + rect.height * paint.to.y,
      stops,
    },
  };
}

function resolveGraphicsStroke(
  stroke: CanvasStroke,
  strokeWidth: number,
  rect: LayoutRect,
  opacity: number,
): GraphicsStrokeSpec | null {
  const paint = resolveGraphicsPaint(stroke.paint, rect, opacity);
  if (paint === null) return null;
  const style = stroke.style ?? "solid";
  const dash =
    style === "dashed"
      ? [strokeWidth * 3, strokeWidth * 2]
      : style === "dotted"
        ? [0, strokeWidth * 2]
        : undefined;
  const lineCap =
    stroke.lineCap ?? (style === "dotted" ? ("round" as const) : undefined);
  return {
    paint,
    width: strokeWidth,
    ...(lineCap === undefined ? {} : { lineCap }),
    ...(stroke.lineJoin === undefined ? {} : { lineJoin: stroke.lineJoin }),
    ...(dash === undefined ? {} : { dash }),
  };
}

function isAxisAlignedLinearPath(
  commands: readonly CanvasVectorPathCommand[],
): boolean {
  let subpathStart: Readonly<{ x: number; y: number }> | undefined;
  let current: Readonly<{ x: number; y: number }> | undefined;
  for (const command of commands) {
    if (command.kind === "move-to") {
      current = { x: command.x, y: command.y };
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

function resolveGraphicsColor(
  token: string,
  opacity: number,
): GraphicsColor | null {
  try {
    const parsed = parseCanvasColor(token);
    const alpha = Math.max(0, Math.min(1, parsed.alpha * opacity));
    return {
      red: parsed.red,
      green: parsed.green,
      blue: parsed.blue,
      alpha,
    };
  } catch {
    return null;
  }
}
