import {
  compileParagraphRasterDisplayList,
  paragraphRasterDisplayCommandBounds,
  paragraphRasterRectsIntersect,
} from "@soeditor/render-kernel";
import type {
  GraphicsColor,
  RasterSurface,
  VectorSurface,
  ParagraphRasterCompileOptions,
  ParagraphRasterDisplayCommand,
  ParagraphRasterDisplayList,
} from "@soeditor/render-kernel";

import type { ParagraphRasterLayer } from "../graphics/paragraph-raster-host.js";

const TRANSPARENT: GraphicsColor = Object.freeze({
  red: 0,
  green: 0,
  blue: 0,
  alpha: 0,
});

export type ParagraphRasterPaintTarget = ParagraphRasterLayer | RasterSurface;

export interface ParagraphRasterPaintOptions extends ParagraphRasterCompileOptions {
  readonly target: ParagraphRasterPaintTarget;
  /** Image-alt paragraph identities known to be unresolved or paint-failed. */
  readonly imageFallbackKeys?: ReadonlySet<string>;
}

export interface ExecuteParagraphRasterDisplayListOptions {
  readonly imageFallbackKeys?: ReadonlySet<string>;
}

/** Execute the Kernel-owned paragraph display list against one raster target. */
export function executeParagraphRasterDisplayList(
  target: ParagraphRasterPaintTarget,
  displayList: ParagraphRasterDisplayList,
  options: ExecuteParagraphRasterDisplayListOptions = {},
): void {
  const { surface, clear } = resolveTarget(target);
  clear();
  paintParagraphRasterCommands(surface, displayList, options.imageFallbackKeys);
  surface.flush();
}

/** A unified target already owns its background, clear and final flush. */
export function paintParagraphRasterCommands(
  surface: RasterSurface | VectorSurface,
  displayList: ParagraphRasterDisplayList,
  imageFallbackKeys?: ReadonlySet<string>,
): void {
  const {
    scale,
    sourceRect,
    targetClip,
    sourceToTargetMatrix,
    damage,
    commands,
  } = displayList;
  surface.save();
  try {
    surface.concat(
      Object.freeze({
        a: scale,
        b: 0,
        c: 0,
        d: scale,
        e: 0,
        f: 0,
      }),
    );
    if (targetClip !== undefined) {
      surface.clipRect(targetClip);
    }
    if (sourceToTargetMatrix !== undefined) {
      surface.concat(sourceToTargetMatrix);
    }
    if (sourceRect !== undefined) {
      surface.clipRect(sourceRect);
    }
    if (damage === undefined) {
      paintCommands(surface, commands, undefined, imageFallbackKeys);
    } else {
      for (const band of damage) {
        surface.save();
        try {
          surface.clipRect(band);
          paintCommands(surface, commands, band, imageFallbackKeys);
        } finally {
          surface.restore();
        }
      }
    }
  } finally {
    surface.restore();
  }
}

/** Compile through Render Kernel, then execute on the Surface-owned target. */
export function paintParagraphRasterPlacement(
  options: ParagraphRasterPaintOptions,
): void {
  const { target, imageFallbackKeys, ...compileOptions } = options;
  executeParagraphRasterDisplayList(
    target,
    compileParagraphRasterDisplayList(compileOptions),
    imageFallbackKeys === undefined ? {} : { imageFallbackKeys },
  );
}

function paintCommands(
  surface: RasterSurface | VectorSurface,
  commands: readonly ParagraphRasterDisplayCommand[],
  damage?: Readonly<{ x: number; y: number; width: number; height: number }>,
  imageFallbackKeys?: ReadonlySet<string>,
): void {
  for (const command of commands) {
    if (
      command.imageFallbackKey !== undefined &&
      imageFallbackKeys?.has(command.imageFallbackKey) !== true
    ) {
      continue;
    }
    if (
      damage !== undefined &&
      !paragraphRasterRectsIntersect(
        damage,
        paragraphRasterDisplayCommandBounds(command),
      )
    ) {
      continue;
    }
    if (command.resource.disposed) {
      throw new Error(
        `Paragraph display-list resource ${command.resource.id} is disposed`,
      );
    }
    if (command.contentClip !== undefined) {
      surface.save();
      try {
        surface.clipRect(command.contentClip);
        command.resource.paint(surface, command.x, command.y);
      } finally {
        surface.restore();
      }
    } else {
      command.resource.paint(surface, command.x, command.y);
    }
  }
}

function resolveTarget(target: ParagraphRasterPaintTarget): {
  readonly surface: RasterSurface;
  readonly clear: () => void;
} {
  if (target.disposed) {
    throw new Error("Paragraph raster paint target is disposed");
  }
  if (isParagraphRasterLayer(target)) {
    if (target.surface.disposed) {
      throw new Error("Paragraph raster surface is disposed");
    }
    return Object.freeze({
      surface: target.surface,
      clear: () => target.clear(),
    });
  }
  return Object.freeze({
    surface: target,
    clear: () => target.clear(TRANSPARENT),
  });
}

function isParagraphRasterLayer(
  target: ParagraphRasterPaintTarget,
): target is ParagraphRasterLayer {
  return "surface" in target;
}
