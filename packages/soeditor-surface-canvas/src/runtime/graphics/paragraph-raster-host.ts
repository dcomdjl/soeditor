import type {
  CanvasGraphicsProvider,
  GraphicsColor,
  RasterSurface,
} from "@soeditor/render-kernel";

const TRANSPARENT: GraphicsColor = Object.freeze({
  red: 0,
  green: 0,
  blue: 0,
  alpha: 0,
});

export interface ParagraphRasterLayer {
  readonly canvas: HTMLCanvasElement;
  readonly surface: RasterSurface;
  readonly disposed: boolean;
  resize(width: number, height: number): void;
  clear(): void;
  compositeInto(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
  ): void;
}

/**
 * Owns one shared reusable transparent CanvasKit scratch layer across all
 * visible paint canvases. Targets paint sequentially, so sharing a single
 * scratch surface avoids per-page CanvasKit buffers (cutting peak RGBA memory
 * from 4x per page down to 1x + one shared scratch) and keeps WebGL context
 * count bounded to 1 regardless of visible page count.
 */
export interface ParagraphRasterHost extends Disposable {
  readonly disposed: boolean;
  acquire(
    paintCanvas: HTMLCanvasElement,
    width: number,
    height: number,
  ): ParagraphRasterLayer;
  /**
   * Acquires the shared scratch layer only when WebGL GPU execution is
   * supported in the active runtime, avoiding premature software surface
   * allocation before command-level origin checks.
   */
  acquireUnifiedWebGLLayer?(
    paintCanvas: HTMLCanvasElement,
    width: number,
    height: number,
  ): ParagraphRasterLayer | null;
  /**
   * Unregister a pooled paint canvas. A prepared batch retains the scratch
   * until its window becomes empty or the host is disposed.
   */
  release(paintCanvas: HTMLCanvasElement): void;
  dispose(): void;
}

export function createParagraphRasterHost(
  document: Document,
  graphics: CanvasGraphicsProvider,
): ParagraphRasterHost & {
  prepareBatch(width: number, height: number, maxPixels: number): void;
} {
  const activePaintCanvases = new Set<HTMLCanvasElement>();
  let batchWidth = 0;
  let batchHeight = 0;
  let maxBatchPixels = 0;
  let sharedLayer: ParagraphRasterLayerImpl | null = null;
  let disposed = false;

  const assertActive = (): void => {
    if (disposed) {
      throw new Error("ParagraphRasterHost is disposed");
    }
    if (graphics.disposed) {
      throw new Error("Canvas graphics provider is disposed");
    }
  };

  const disposeSharedLayer = (): void => {
    const layer = sharedLayer;
    sharedLayer = null;
    layer?.dispose();
  };

  return Object.freeze({
    get disposed(): boolean {
      return disposed;
    },

    prepareBatch(width: number, height: number, maxPixels: number) {
      assertActive();
      batchWidth = width;
      batchHeight = height;
      maxBatchPixels = maxPixels;
      if (!width || !height) {
        disposeSharedLayer();
        return;
      }
      if (!sharedLayer) return;
      const pixels = sharedLayer.surface.width * sharedLayer.surface.height;
      // Reserve the high-water mark across scroll jumps. Shrink if the new
      // window needs its bytes or uses less than a quarter of the allocation.
      if (pixels > maxPixels || pixels > 4 * width * height)
        sharedLayer.resize(width, height);
    },

    acquire(
      paintCanvas: HTMLCanvasElement,
      width: number,
      height: number,
    ): ParagraphRasterLayer {
      assertActive();
      activePaintCanvases.add(paintCanvas);
      if (width <= batchWidth && height <= batchHeight) {
        width = batchWidth;
        height = batchHeight;
      }
      if (sharedLayer === null || sharedLayer.disposed) {
        const canvas = document.createElement("canvas");
        const surface = graphics.createRasterSurface(canvas, width, height);
        sharedLayer = new ParagraphRasterLayerImpl(canvas, surface);
      } else if (
        width > sharedLayer.surface.width ||
        height > sharedLayer.surface.height
      ) {
        const w = Math.max(width, sharedLayer.surface.width);
        const h = Math.max(height, sharedLayer.surface.height);
        // A full-page capture can be taller but narrower than the live
        // viewport. Keep both extents only if their product fits the budget.
        if (w * h <= maxBatchPixels && w * h <= 4 * width * height)
          sharedLayer.resize(w, h);
        else sharedLayer.resize(width, height);
      }
      return sharedLayer;
    },

    acquireUnifiedWebGLLayer(
      paintCanvas: HTMLCanvasElement,
      width: number,
      height: number,
    ): ParagraphRasterLayer | null {
      assertActive();
      if (
        typeof globalThis.WebGLRenderingContext !== "function" &&
        typeof globalThis.WebGL2RenderingContext !== "function"
      ) {
        return null;
      }
      if (
        sharedLayer !== null &&
        !sharedLayer.disposed &&
        sharedLayer.surface.backend !== "webgl"
      ) {
        return null;
      }
      const layer = this.acquire(paintCanvas, width, height);
      return layer.surface.backend === "webgl" ? layer : null;
    },

    release(paintCanvas: HTMLCanvasElement): void {
      if (disposed) {
        return;
      }
      if (!activePaintCanvases.delete(paintCanvas)) {
        return;
      }
      // A scroll jump can release every previous tile before acquiring its
      // replacements. The batch owns the layer through that transition.
      if (batchWidth === 0 && activePaintCanvases.size === 0)
        disposeSharedLayer();
      else if (
        batchWidth > 0 &&
        sharedLayer &&
        sharedLayer.surface.width * sharedLayer.surface.height > maxBatchPixels
      ) {
        sharedLayer.resize(batchWidth, batchHeight);
      }
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      activePaintCanvases.clear();
      disposeSharedLayer();
    },

    [Symbol.dispose](): void {
      this.dispose();
    },
  });
}

class ParagraphRasterLayerImpl implements ParagraphRasterLayer, Disposable {
  readonly canvas: HTMLCanvasElement;
  readonly surface: RasterSurface;
  #disposed = false;

  constructor(canvas: HTMLCanvasElement, surface: RasterSurface) {
    this.canvas = canvas;
    this.surface = surface;
  }

  get disposed(): boolean {
    return this.#disposed || this.surface.disposed;
  }

  resize(width: number, height: number): void {
    this.#assertActive();
    this.surface.resize(width, height);
  }

  clear(): void {
    this.#assertActive();
    this.surface.clear(TRANSPARENT);
  }

  compositeInto(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
  ): void {
    this.#assertActive();
    if (typeof context.drawImage !== "function") {
      throw new Error("Paragraph raster compositing requires drawImage()");
    }
    // The caller starts the following Canvas2D foreground pass with an
    // explicit transform, so no ambient state needs to cross this device-space
    // composite boundary.
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(this.canvas, 0, 0, width, height, 0, 0, width, height);
    // WebKit can defer a drawImage sourced from CanvasKit's detached software
    // canvas until after that reusable source is cleared for the next
    // placement. A one-pixel destination self-copy makes the first composite
    // observable without reading pixels (which must remain safe for a tainted
    // image canvas). source-atop preserves that destination pixel, including
    // partial alpha. Preserve only the one state field the fence changes so
    // it remains a narrow compositor boundary rather than a new paint pass.
    const previousCompositeOperation = context.globalCompositeOperation;
    try {
      context.globalCompositeOperation = "source-atop";
      context.drawImage(context.canvas, 0, 0, 1, 1, 0, 0, 1, 1);
    } finally {
      context.globalCompositeOperation = previousCompositeOperation;
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.surface.dispose();
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #assertActive(): void {
    if (this.disposed) {
      throw new Error("ParagraphRasterLayer is disposed");
    }
  }
}
