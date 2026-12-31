import {
  compileCanvasPrimitiveDisplayList,
  compileCanvasTargetBackground,
  compileCanvasTargetDisplayList,
  compileParagraphRasterDisplayList,
} from "@soeditor/render-kernel";
import type {
  GraphicsColor,
  RasterSurface,
  CanvasDisplayListInput,
} from "@soeditor/render-kernel";
import type { Canvas2DContext } from "../runtime/context.js";
import type { ParagraphRasterHost } from "../runtime/graphics/paragraph-raster-host.js";
import type { CanvasImageResolver } from "../runtime/image-cache.js";
import { executeCanvasTargetDisplayList } from "../runtime/paint/display-list.js";

export interface ExecuteCanvasDisplayListForTestOptions extends CanvasDisplayListInput {
  /** Exact target allocation used by tiled/private rasters. */
  readonly backingSize?: {
    readonly width: number;
    readonly height: number;
  };
  readonly imageResolver?: CanvasImageResolver;
  readonly onImagePaintFailure?: (fallbackKey: string) => void;
}

/**
 * Drives the same compile -> validated target list -> backend executor path as
 * Canvas Surface. This testing entry intentionally owns no paint semantics.
 */
export function executeCanvasDisplayListForTest(
  context: Canvas2DContext,
  canvas: HTMLCanvasElement,
  options: ExecuteCanvasDisplayListForTestOptions,
): void {
  const backingWidth =
    options.backingSize?.width ??
    Math.max(1, Math.ceil(options.cssWidth * options.dpr));
  const backingHeight =
    options.backingSize?.height ??
    Math.max(1, Math.ceil(options.cssHeight * options.dpr));
  const targetId = "test-target";
  const common = Object.freeze({ ...options });
  const displayList = compileCanvasTargetDisplayList({
    origin: {
      targetId,
      rasterId: "test-raster",
      targetLocalRect: {
        x: 0,
        y: 0,
        width: options.cssWidth / options.zoom,
        height: options.cssHeight / options.zoom,
      },
      backingWidth,
      backingHeight,
    },
    targetBackground: compileCanvasTargetBackground({
      ...common,
      pass: "background",
    }),
    placements: [
      {
        origin: {
          targetId,
          placementId: "test-placement",
          fragmentId: "test-fragment",
          flowId: "test-flow",
        },
        background: compileCanvasPrimitiveDisplayList({
          ...common,
          pass: "background",
        }),
        paragraph: compileParagraphRasterDisplayList({
          layout: options.layout,
          dpr: options.dpr,
          zoom: options.zoom,
          ...(options.sourceRect === undefined
            ? {}
            : { sourceRect: options.sourceRect }),
          ...(options.sourceToTargetMatrix === undefined
            ? {}
            : { sourceToTargetMatrix: options.sourceToTargetMatrix }),
          ...(options.targetClip === undefined
            ? {}
            : { targetClip: options.targetClip }),
          ...(options.damage === undefined ? {} : { damage: options.damage }),
        }),
        foreground: compileCanvasPrimitiveDisplayList({
          ...common,
          pass: "foreground",
        }),
        overlay: compileCanvasPrimitiveDisplayList({
          ...common,
          pass: "overlay",
        }),
      },
    ],
  });

  executeCanvasTargetDisplayList(displayList, {
    context: context as CanvasRenderingContext2D,
    canvas,
    paragraphRasterHost: createNoopParagraphRasterHost(),
    backingWidth,
    backingHeight,
    imageResolver: options.imageResolver ?? (() => null),
    ...(options.onImagePaintFailure === undefined
      ? {}
      : { onImagePaintFailure: options.onImagePaintFailure }),
    isOriginCurrent: () => true,
  });
}

function createNoopParagraphRasterHost(): ParagraphRasterHost {
  const surface = createNoopRasterSurface();
  return {
    disposed: false,
    acquire() {
      return {
        canvas: document.createElement("canvas"),
        surface,
        disposed: false,
        resize() {},
        clear() {},
        compositeInto() {},
      };
    },
    release() {},
    dispose() {},
    [Symbol.dispose]() {},
  };
}

function createNoopRasterSurface(): RasterSurface {
  return {
    backend: "software",
    canvas: document.createElement("canvas"),
    width: 1,
    height: 1,
    disposed: false,
    clear(_color: GraphicsColor) {},
    save() {},
    restore() {},
    concat() {},
    clipRect() {},
    resize() {},
    flush() {},
    dispose() {},
    [Symbol.dispose]() {},
  };
}
