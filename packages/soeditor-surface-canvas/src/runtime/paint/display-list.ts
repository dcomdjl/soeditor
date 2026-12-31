import {
  computeImageRects,
  materializeDevicePixelAlignedFillRect,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  GraphicsAffineTransform,
  CanvasChromeStyle,
  CanvasNonTextDisplayCommand,
  CanvasPrimitiveDisplayList,
  CanvasTargetBackgroundDisplayCommand,
  CanvasTargetDisplayList,
  CanvasTargetDisplayOrigin,
} from "@soeditor/render-kernel";
import type { ParagraphRasterHost } from "../graphics/paragraph-raster-host.js";
import type {
  CanvasImageResolver,
  ResolvedCanvasImage as BrowserResolvedCanvasImage,
} from "../image-cache.js";
import {
  configureCanvasStroke,
  paintCanvasChromeOperations,
  resolveCanvasPaint,
  withCanvasOpacity,
} from "./chrome-paint.js";
import { executeParagraphRasterDisplayList } from "./paragraph-raster-pass.js";
import {
  executeCanvasTargetDisplayListOnSurface,
  supportsUnifiedRasterSurfaceExecution,
} from "./raster-surface-display-list.js";
import {
  resolveBorderSideGeometry,
  resolveCornerRadii,
} from "./primitive-geometry.js";
import { paintCanvasVectorOperations } from "./vector-paint.js";

export interface ExecuteCanvasTargetDisplayListOptions {
  readonly context: CanvasRenderingContext2D;
  readonly canvas: HTMLCanvasElement;
  readonly paragraphRasterHost: ParagraphRasterHost;
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly imageResolver: CanvasImageResolver;
  readonly onImagePaintFailure?: (fallbackKey: string) => void;
  readonly forcedImageFallbackKeys?: ReadonlySet<string>;
  /**
   * Reuses the Surface's existing accepted/candidate authority. Returning
   * false marks this one-shot list stale; no later command may execute.
   */
  readonly isOriginCurrent: (origin: CanvasTargetDisplayOrigin) => boolean;
}

// The shared scratch can exceed this edge tile. Scope the clear and all
// commands in device space, before placement transforms or damage clips.
function paintScratch<T>(
  layer: ReturnType<ParagraphRasterHost["acquire"]>,
  {
    backingWidth: width,
    backingHeight: height,
  }: ExecuteCanvasTargetDisplayListOptions,
  draw: () => T,
): T {
  const { surface } = layer;
  if (surface.width === width && surface.height === height) return draw();
  surface.save();
  try {
    surface.clipRect({ x: 0, y: 0, width, height });
    return draw();
  } finally {
    surface.restore();
  }
}

/**
 * Execute one Kernel-compiled target list. A false result means the existing
 * Surface authority became stale before the whole list completed.
 */
export function executeCanvasTargetDisplayList(
  displayList: CanvasTargetDisplayList,
  options: ExecuteCanvasTargetDisplayListOptions,
): boolean {
  if (!options.isOriginCurrent(displayList.origin)) {
    return false;
  }
  const resolvedImages = resolveDisplayListImages(displayList, options);
  const imageFallbackKeys = new Set<string>();
  for (const [fallbackKey, image] of resolvedImages.byFallbackKey) {
    if (image === null) {
      imageFallbackKeys.add(fallbackKey);
    }
  }
  const sharedGpuLayer = acquireUnifiedWebGLLayer(displayList, options);
  if (sharedGpuLayer !== null) {
    const completed = paintScratch(sharedGpuLayer, options, () => {
      sharedGpuLayer.clear();
      return executeCanvasTargetDisplayListOnSurface(
        displayList,
        sharedGpuLayer.surface,
        {
          isOriginCurrent: options.isOriginCurrent,
          imageFallbackKeys,
          imagesByFallbackKey: resolvedImages.byFallbackKey,
          onImagePaintFailure: options.onImagePaintFailure,
        },
      );
    });
    if (completed) {
      if (!options.isOriginCurrent(displayList.origin)) {
        return false;
      }
      presentUnifiedLayerToTargetCanvas(displayList, sharedGpuLayer, options);
      return options.isOriginCurrent(displayList.origin);
    }
  }
  for (const command of displayList.commands) {
    if (!options.isOriginCurrent(displayList.origin)) {
      return false;
    }
    if (command.kind === "target-background") {
      executeTargetBackground(options, command);
    } else if (command.kind === "target-foreground") {
      const context = options.context;
      context.save();
      try {
        context.setTransform(command.scale, 0, 0, command.scale, 0, 0);
        context.beginPath();
        for (const rect of command.damage ?? [
          { x: 0, y: 0, width: command.width, height: command.height },
        ])
          context.rect(rect.x, rect.y, rect.width, rect.height);
        context.clip();
        for (const item of command.decorations)
          withCanvasOpacity(context, item.opacity ?? 1, () => {
            context.fillStyle = item.color;
            context.fillRect(
              item.rect.x,
              item.rect.y,
              item.rect.width,
              item.rect.height,
            );
          });
      } finally {
        context.restore();
      }
    } else if (command.kind === "canvas-primitives") {
      executePrimitiveDisplayList(
        options.context,
        command.displayList,
        resolvedImages.byFallbackKey,
        options.onImagePaintFailure,
      );
    } else {
      const paragraphLayer = options.paragraphRasterHost.acquire(
        options.canvas,
        options.backingWidth,
        options.backingHeight,
      );
      paintScratch(paragraphLayer, options, () =>
        executeParagraphRasterDisplayList(paragraphLayer, command.displayList, {
          imageFallbackKeys,
        }),
      );
      paragraphLayer.compositeInto(
        options.context,
        options.backingWidth,
        options.backingHeight,
      );
    }
  }
  return options.isOriginCurrent(displayList.origin);
}

function acquireUnifiedWebGLLayer(
  displayList: CanvasTargetDisplayList,
  options: ExecuteCanvasTargetDisplayListOptions,
): ReturnType<ParagraphRasterHost["acquire"]> | null {
  if (
    typeof options.paragraphRasterHost.acquireUnifiedWebGLLayer !==
      "function" ||
    !displayList.commands.some((command) => command.kind === "paragraph") ||
    typeof options.context.clearRect !== "function" ||
    typeof options.context.drawImage !== "function"
  ) {
    return null;
  }
  const layer = options.paragraphRasterHost.acquireUnifiedWebGLLayer(
    options.canvas,
    options.backingWidth,
    options.backingHeight,
  );
  return layer !== null && supportsUnifiedRasterSurfaceExecution(layer.surface)
    ? layer
    : null;
}

function presentUnifiedLayerToTargetCanvas(
  displayList: CanvasTargetDisplayList,
  layer: ReturnType<ParagraphRasterHost["acquire"]>,
  options: ExecuteCanvasTargetDisplayListOptions,
): void {
  let backingResized = false;
  if (options.canvas.width !== options.backingWidth) {
    options.canvas.width = options.backingWidth;
    backingResized = true;
  }
  if (options.canvas.height !== options.backingHeight) {
    options.canvas.height = options.backingHeight;
    backingResized = true;
  }
  const bg = displayList.commands.find(
    (cmd): cmd is CanvasTargetBackgroundDisplayCommand =>
      cmd.kind === "target-background",
  );
  const damage = !backingResized ? bg?.damage : undefined;
  if (
    damage !== undefined &&
    bg !== undefined &&
    typeof options.context.save === "function" &&
    typeof options.context.restore === "function" &&
    typeof options.context.beginPath === "function" &&
    typeof options.context.rect === "function" &&
    typeof options.context.clip === "function"
  ) {
    options.context.save();
    try {
      options.context.setTransform(bg.scale, 0, 0, bg.scale, 0, 0);
      options.context.beginPath();
      for (const band of damage) {
        options.context.rect(band.x, band.y, band.width, band.height);
      }
      options.context.clip();
      for (const band of damage) {
        options.context.clearRect(band.x, band.y, band.width, band.height);
      }
      layer.compositeInto(
        options.context,
        options.backingWidth,
        options.backingHeight,
      );
    } finally {
      options.context.restore();
    }
    return;
  }
  options.context.setTransform(1, 0, 0, 1, 0, 0);
  options.context.clearRect(0, 0, options.backingWidth, options.backingHeight);
  layer.compositeInto(
    options.context,
    options.backingWidth,
    options.backingHeight,
  );
}

function executeTargetBackground(
  options: ExecuteCanvasTargetDisplayListOptions,
  command: CanvasTargetBackgroundDisplayCommand,
): void {
  let backingResized = false;
  if (options.canvas.width !== options.backingWidth) {
    options.canvas.width = options.backingWidth;
    backingResized = true;
  }
  if (options.canvas.height !== options.backingHeight) {
    options.canvas.height = options.backingHeight;
    backingResized = true;
  }
  options.context.setTransform(command.scale, 0, 0, command.scale, 0, 0);
  const bands =
    (!backingResized ? command.damage : undefined) ??
    Object.freeze([
      Object.freeze({
        x: 0,
        y: 0,
        width: command.width + 1,
        height: command.height + 1,
      }),
    ]);
  for (const band of bands) {
    options.context.clearRect(band.x, band.y, band.width, band.height);
    options.context.fillStyle = command.background;
    options.context.fillRect(band.x, band.y, band.width, band.height);
  }
  if (command.decorations !== undefined) {
    options.context.save();
    options.context.beginPath();
    for (const band of bands)
      options.context.rect(band.x, band.y, band.width, band.height);
    options.context.clip();
    for (const { rect, color, layer, opacity } of command.decorations) {
      if (layer === "foreground") continue;
      withCanvasOpacity(options.context, opacity ?? 1, () => {
        options.context.fillStyle = color;
        options.context.fillRect(rect.x, rect.y, rect.width, rect.height);
      });
    }
    options.context.restore();
  }
  if (command.border !== undefined) {
    options.context.save();
    options.context.beginPath();
    for (const band of bands) {
      options.context.rect(band.x, band.y, band.width, band.height);
    }
    options.context.clip();
    // The border is target chrome inside the target bounds: the stroke stays
    // fully within [0, width] x [0, height] with its outer edge on the bounds.
    const borderWidth = command.border.width;
    options.context.lineWidth = borderWidth;
    options.context.strokeStyle = command.border.color;
    options.context.strokeRect(
      command.border.rect.x + borderWidth / 2,
      command.border.rect.y + borderWidth / 2,
      Math.max(0, command.border.rect.width - borderWidth),
      Math.max(0, command.border.rect.height - borderWidth),
    );
    options.context.restore();
  }
}

function executePrimitiveDisplayList(
  context: CanvasRenderingContext2D,
  displayList: CanvasPrimitiveDisplayList,
  imagesByFallbackKey: ReadonlyMap<string, BrowserResolvedCanvasImage | null>,
  onImagePaintFailure: ((fallbackKey: string) => void) | undefined,
): void {
  const targetToDeviceTransform = Object.freeze({
    a: displayList.scale,
    b: 0,
    c: 0,
    d: displayList.scale,
    e: 0,
    f: 0,
  });
  const matrix = displayList.sourceToTargetMatrix;
  const logicalToDeviceTransform =
    matrix === undefined
      ? targetToDeviceTransform
      : Object.freeze({
          a: matrix.a * displayList.scale,
          b: matrix.b * displayList.scale,
          c: matrix.c * displayList.scale,
          d: matrix.d * displayList.scale,
          e: matrix.e * displayList.scale,
          f: matrix.f * displayList.scale,
        });
  context.setTransform(displayList.scale, 0, 0, displayList.scale, 0, 0);
  if (displayList.targetClip === undefined && matrix !== undefined) {
    context.setTransform(
      logicalToDeviceTransform.a,
      logicalToDeviceTransform.b,
      logicalToDeviceTransform.c,
      logicalToDeviceTransform.d,
      logicalToDeviceTransform.e,
      logicalToDeviceTransform.f,
    );
  }
  for (const command of displayList.commands) {
    const alignedFillRect =
      command.kind === "fill-rect" && command.rasterAlignment === "device-pixel"
        ? materializeDevicePixelAlignedFillRect(
            command.rect,
            logicalToDeviceTransform,
          )
        : undefined;
    const aligned = alignedFillRect !== undefined;
    if (displayList.targetClip !== undefined) context.save();
    try {
      if (displayList.targetClip !== undefined) {
        // A wide flow also has a target clip, even when its block size fits.
        // Materialize every clip on this command's path on the same device
        // lattice; other commands keep their original fractional clips.
        const targetClip = aligned
          ? (materializeDevicePixelAlignedFillRect(
              displayList.targetClip,
              targetToDeviceTransform,
            ) ?? displayList.targetClip)
          : displayList.targetClip;
        context.beginPath();
        context.roundRect(
          targetClip.x,
          targetClip.y,
          targetClip.width,
          targetClip.height,
          0,
        );
        context.clip();
        if (matrix !== undefined)
          context.setTransform(
            logicalToDeviceTransform.a,
            logicalToDeviceTransform.b,
            logicalToDeviceTransform.c,
            logicalToDeviceTransform.d,
            logicalToDeviceTransform.e,
            logicalToDeviceTransform.f,
          );
      }
      const contentClip =
        command.contentClip === undefined
          ? undefined
          : aligned
            ? (materializeDevicePixelAlignedFillRect(
                command.contentClip,
                logicalToDeviceTransform,
              ) ?? command.contentClip)
            : command.contentClip;
      const restoreContentClip = beginContentClip(context, contentClip);
      try {
        executeNonTextDisplayCommand(
          context,
          command,
          imagesByFallbackKey,
          onImagePaintFailure,
          logicalToDeviceTransform,
          alignedFillRect,
        );
      } finally {
        restoreContentClip?.();
      }
    } finally {
      if (displayList.targetClip !== undefined) context.restore();
    }
  }
}

function executeNonTextDisplayCommand(
  context: CanvasRenderingContext2D,
  command: CanvasNonTextDisplayCommand,
  imagesByFallbackKey: ReadonlyMap<string, BrowserResolvedCanvasImage | null>,
  onImagePaintFailure: ((fallbackKey: string) => void) | undefined,
  logicalToDeviceTransform: GraphicsAffineTransform,
  alignedFillRect?: LayoutRect,
): void {
  if (command.kind === "fill-rect") {
    const rect = alignedFillRect ?? command.rect;
    context.fillStyle = command.color;
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    return;
  }
  if (command.kind === "chrome") {
    paintCanvasChromeOperations(
      context,
      [command.operation],
      logicalToDeviceTransform,
    );
    return;
  }
  if (command.kind === "vector") {
    paintCanvasVectorOperations(
      context,
      [command.operation],
      logicalToDeviceTransform,
    );
    return;
  }
  if (command.kind === "box-border-side") {
    paintBoxBorderSide(context, command, logicalToDeviceTransform);
    return;
  }
  const image = imagesByFallbackKey.get(command.fallbackKey) ?? null;
  if (image === null) {
    return;
  }
  const restoreClip = beginImageClip(
    context,
    command.rect,
    command.borderRadius,
  );
  try {
    if (!paintResolvedImage(context, image, command.rect, command.fit)) {
      onImagePaintFailure?.(command.fallbackKey);
    }
  } finally {
    restoreClip?.();
  }
}

function beginContentClip(
  context: CanvasRenderingContext2D,
  clip: LayoutRect | undefined,
): (() => void) | undefined {
  if (clip === undefined) {
    return undefined;
  }
  context.save();
  context.beginPath();
  context.rect(clip.x, clip.y, clip.width, clip.height);
  context.clip();
  return () => context.restore();
}

function paintBoxBorderSide(
  context: CanvasRenderingContext2D,
  command: Extract<
    CanvasNonTextDisplayCommand,
    { readonly kind: "box-border-side" }
  >,
  logicalToDeviceTransform: GraphicsAffineTransform,
): void {
  const edge = resolveBorderSideGeometry(command, logicalToDeviceTransform);
  if (edge === null) return;
  const { stroke } = command;
  const { rect, strokeWidth } = edge;
  withCanvasOpacity(context, command.opacity, () => {
    context.save();
    try {
      context.beginPath();
      context.moveTo(edge.x1, edge.y1);
      context.lineTo(edge.x2, edge.y2);
      context.strokeStyle = resolveCanvasPaint(context, stroke.paint, rect);
      context.lineWidth = strokeWidth;
      configureCanvasStroke(
        context,
        strokeWidth === stroke.width
          ? stroke
          : Object.freeze({ ...stroke, width: strokeWidth }),
      );
      context.stroke();
    } finally {
      context.restore();
    }
  });
}

function resolveDisplayListImages(
  displayList: CanvasTargetDisplayList,
  options: ExecuteCanvasTargetDisplayListOptions,
): {
  readonly byFallbackKey: ReadonlyMap<
    string,
    BrowserResolvedCanvasImage | null
  >;
} {
  const bySource = new Map<string, BrowserResolvedCanvasImage | null>();
  const byFallbackKey = new Map<string, BrowserResolvedCanvasImage | null>();
  for (const command of displayList.commands) {
    if (command.kind !== "canvas-primitives") {
      continue;
    }
    for (const primitive of command.displayList.commands) {
      if (primitive.kind !== "image") {
        continue;
      }
      if (options.forcedImageFallbackKeys?.has(primitive.fallbackKey)) {
        byFallbackKey.set(primitive.fallbackKey, null);
        continue;
      }
      let resolved = bySource.get(primitive.src);
      if (resolved === undefined) {
        resolved = options.imageResolver(primitive.src);
        bySource.set(primitive.src, resolved);
      }
      byFallbackKey.set(primitive.fallbackKey, resolved);
    }
  }
  return Object.freeze({ byFallbackKey });
}

function paintResolvedImage(
  context: CanvasRenderingContext2D,
  image: BrowserResolvedCanvasImage,
  rect: LayoutRect,
  fit: "fill" | "contain" | "cover",
): boolean {
  try {
    const { src, dst } = computeImageRects(
      image.naturalWidth,
      image.naturalHeight,
      rect,
      fit,
    );
    if (fit === "cover") {
      context.drawImage(
        image.source,
        src.x,
        src.y,
        src.width,
        src.height,
        dst.x,
        dst.y,
        dst.width,
        dst.height,
      );
    } else {
      context.drawImage(image.source, dst.x, dst.y, dst.width, dst.height);
    }
    return true;
  } catch {
    return false;
  }
}

function beginImageClip(
  context: CanvasRenderingContext2D,
  rect: LayoutRect,
  borderRadius: CanvasChromeStyle["borderRadius"],
): (() => void) | undefined {
  const radii = resolveCornerRadii(borderRadius, rect);
  if (!radii.some((radius) => radius > 0)) return undefined;
  context.save();
  context.beginPath();
  context.roundRect(rect.x, rect.y, rect.width, rect.height, radii);
  context.clip();
  return () => context.restore();
}
