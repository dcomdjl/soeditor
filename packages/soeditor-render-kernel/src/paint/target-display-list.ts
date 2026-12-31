import type {
  CanvasTargetBorder,
  CanvasTargetDecoration,
} from "../composition/types.js";
import type { GraphicsAffineTransform } from "../graphics/types.js";
import type { LayoutRect } from "../shared/geometry.js";
import type {
  CanvasChromeStyle,
  CanvasCornerRadii,
  CanvasStroke,
} from "../style/types.js";
import type { CanvasChromePaintOperation } from "./chrome.js";
import type { ParagraphRasterDisplayList } from "./paragraph-raster-display-list.js";
import type { CanvasVectorPaintOperation } from "./vector.js";

export type CanvasDisplayPass =
  "background" | "content" | "foreground" | "overlay";

export interface CanvasTargetDisplayOrigin {
  readonly targetId: string;
  readonly rasterId: string;
  readonly targetLocalRect: LayoutRect;
  readonly backingWidth: number;
  readonly backingHeight: number;
}

export interface CanvasPlacementDisplayOrigin {
  readonly targetId: string;
  readonly placementId: string;
  readonly fragmentId: string;
  readonly flowId: string;
}

export interface CanvasTargetBackgroundDisplayCommand {
  readonly kind: "target-background";
  readonly pass: "background";
  readonly zOrder: 0;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly background: string;
  /** Optional uniform border painted inside the target bounds after the fill. */
  readonly border?: CanvasTargetBorder & { readonly rect: LayoutRect };
  readonly decorations?: readonly CanvasTargetDecoration[];
  readonly damage?: readonly LayoutRect[];
}

export type CanvasNonTextDisplayCommand =
  | Readonly<{
      kind: "fill-rect";
      rect: LayoutRect;
      color: string;
      /** Paint-only snapping for crisp structural edges; source geometry stays unchanged. */
      rasterAlignment?: "device-pixel";
      contentClip?: LayoutRect;
    }>
  | Readonly<{
      kind: "chrome";
      operation: CanvasChromePaintOperation;
      contentClip?: LayoutRect;
    }>
  | Readonly<{
      kind: "vector";
      operation: CanvasVectorPaintOperation;
      contentClip?: LayoutRect;
    }>
  | Readonly<{
      kind: "image";
      src: string;
      fallbackKey: string;
      rect: LayoutRect;
      fit: "fill" | "contain" | "cover";
      borderRadius?: CanvasChromeStyle["borderRadius"];
      contentClip?: LayoutRect;
    }>
  | Readonly<{
      kind: "box-border-side";
      side: "top" | "right" | "bottom" | "left";
      rect: LayoutRect;
      stroke: CanvasStroke;
      borderRadius: number | CanvasCornerRadii;
      opacity: number;
      contentClip?: LayoutRect;
    }>;

export interface CanvasPrimitiveDisplayList {
  readonly kind: "canvas-primitive-display-list";
  readonly pass: "background" | "foreground" | "overlay";
  readonly scale: number;
  readonly sourceRect?: LayoutRect;
  readonly sourceToTargetMatrix?: GraphicsAffineTransform;
  readonly targetClip?: LayoutRect;
  readonly commands: readonly CanvasNonTextDisplayCommand[];
}

export interface CanvasTargetDisplayPlacement {
  readonly origin: CanvasPlacementDisplayOrigin;
  readonly background: CanvasPrimitiveDisplayList;
  readonly paragraph: ParagraphRasterDisplayList;
  readonly foreground: CanvasPrimitiveDisplayList;
  readonly overlay: CanvasPrimitiveDisplayList;
}

export type CanvasTargetDisplayCommand =
  | Readonly<{
      kind: "target-foreground";
      pass: "foreground";
      zOrder: number;
      scale: number;
      width: number;
      height: number;
      decorations: readonly CanvasTargetDecoration[];
      damage?: readonly LayoutRect[];
    }>
  | CanvasTargetBackgroundDisplayCommand
  | Readonly<{
      kind: "canvas-primitives";
      pass: "background" | "foreground" | "overlay";
      placementIndex: number;
      placementOrigin: CanvasPlacementDisplayOrigin;
      zOrder: number;
      displayList: CanvasPrimitiveDisplayList;
    }>
  | Readonly<{
      kind: "paragraph";
      pass: "content";
      placementIndex: number;
      placementOrigin: CanvasPlacementDisplayOrigin;
      zOrder: number;
      displayList: ParagraphRasterDisplayList;
    }>;

export interface CanvasTargetDisplayList {
  readonly kind: "canvas-target-display-list";
  readonly origin: CanvasTargetDisplayOrigin;
  readonly commands: readonly CanvasTargetDisplayCommand[];
}

export interface CompileCanvasTargetDisplayListOptions {
  readonly origin: CanvasTargetDisplayOrigin;
  readonly targetBackground: Omit<
    CanvasTargetBackgroundDisplayCommand,
    "kind" | "pass" | "zOrder"
  >;
  readonly placements: readonly CanvasTargetDisplayPlacement[];
}

/** Freeze one compiled primitive pass; Kernel-compiled data is not re-validated. */
export function createCanvasPrimitiveDisplayList(
  value: CanvasPrimitiveDisplayList,
): CanvasPrimitiveDisplayList {
  return Object.freeze({
    ...value,
    commands: Object.freeze([...value.commands]),
  });
}

export function compileCanvasTargetDisplayList(
  options: CompileCanvasTargetDisplayListOptions,
): CanvasTargetDisplayList {
  const background: CanvasTargetBackgroundDisplayCommand = Object.freeze({
    kind: "target-background" as const,
    pass: "background" as const,
    zOrder: 0 as const,
    ...options.targetBackground,
  });
  const commands: CanvasTargetDisplayCommand[] = [background];
  options.placements.forEach((placement, placementIndex) => {
    const placementOrigin = placement.origin;
    commands.push(
      Object.freeze({
        kind: "canvas-primitives" as const,
        pass: "background" as const,
        placementIndex,
        placementOrigin,
        zOrder: commands.length,
        displayList: placement.background,
      }),
      Object.freeze({
        kind: "paragraph" as const,
        pass: "content" as const,
        placementIndex,
        placementOrigin,
        zOrder: commands.length + 1,
        displayList: placement.paragraph,
      }),
      Object.freeze({
        kind: "canvas-primitives" as const,
        pass: "foreground" as const,
        placementIndex,
        placementOrigin,
        zOrder: commands.length + 2,
        displayList: placement.foreground,
      }),
      Object.freeze({
        kind: "canvas-primitives" as const,
        pass: "overlay" as const,
        placementIndex,
        placementOrigin,
        zOrder: commands.length + 3,
        displayList: placement.overlay,
      }),
    );
  });
  const foreground =
    background.decorations?.filter((item) => item.layer === "foreground") ?? [];
  if (foreground.length > 0)
    commands.push(
      Object.freeze({
        kind: "target-foreground",
        pass: "foreground",
        zOrder: commands.length,
        scale: background.scale,
        width: background.width,
        height: background.height,
        decorations: Object.freeze(foreground),
        ...(background.damage === undefined
          ? {}
          : { damage: background.damage }),
      }),
    );
  return Object.freeze({
    kind: "canvas-target-display-list" as const,
    origin: options.origin,
    commands: Object.freeze(commands),
  });
}
