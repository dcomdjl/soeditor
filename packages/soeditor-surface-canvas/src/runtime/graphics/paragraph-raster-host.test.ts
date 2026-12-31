import { describe, expect, it } from "vitest";

import { createParagraphRasterHost } from "./paragraph-raster-host.js";
import type {
  CanvasGraphicsProvider,
  GraphicsAffineTransform,
  GraphicsColor,
  GraphicsRect,
  ParagraphArtifact,
  ParagraphInput,
  RasterCanvas,
  RasterSurface,
} from "@soeditor/render-kernel";

describe("paragraph raster host", () => {
  it("reuses a layer per paint canvas, resizes it and composites in device space", () => {
    const provider = new FakeGraphicsProvider();
    const host = createParagraphRasterHost(document, provider);
    const paintCanvas = document.createElement("canvas");
    const first = host.acquire(paintCanvas, 320, 180);

    first.clear();
    const calls: unknown[][] = [];
    const contextState = {
      canvas: paintCanvas,
      globalCompositeOperation: "source-over",
      setTransform: (...values: number[]) =>
        calls.push(["setTransform", ...values]),
      drawImage: (...values: unknown[]) => calls.push(["drawImage", ...values]),
    };
    const context = contextState as unknown as CanvasRenderingContext2D;
    first.compositeInto(context, 320, 180);

    const second = host.acquire(paintCanvas, 640, 360);
    expect(second).toBe(first);
    expect(second.surface.width).toBe(640);
    expect(second.surface.height).toBe(360);
    expect(provider.createdSurfaces).toHaveLength(1);
    expect(provider.createdSurfaces[0]?.clearCount).toBe(1);
    expect(calls.map((call) => call[0])).toEqual([
      "setTransform",
      "drawImage",
      "drawImage",
    ]);
    expect(calls[1]?.slice(-4)).toEqual([0, 0, 320, 180]);
    expect(calls[2]).toEqual([
      "drawImage",
      paintCanvas,
      0,
      0,
      1,
      1,
      0,
      0,
      1,
      1,
    ]);
    expect(context.globalCompositeOperation).toBe("source-over");

    host.dispose();
    expect(first.disposed).toBe(true);
    expect(provider.disposed).toBe(false);
  });

  it("keeps the batch capacity for edge tiles and copies only active pixels", () => {
    const provider = new FakeGraphicsProvider();
    const host = createParagraphRasterHost(document, provider);
    const canvas = document.createElement("canvas");
    const layer = host.acquire(canvas, 2048, 2048);
    try {
      for (const [width, height] of [
        [1127, 2048],
        [2048, 443],
        [1127, 443],
      ] as const) {
        expect(host.acquire(canvas, width, height)).toBe(layer);
        expect(layer.surface).toMatchObject({ width: 2048, height: 2048 });
        const draws: unknown[][] = [];
        layer.compositeInto(
          {
            canvas,
            setTransform() {},
            drawImage(...args: unknown[]) {
              draws.push(args);
            },
          } as unknown as CanvasRenderingContext2D,
          width,
          height,
        );
        expect(draws[0]).toEqual([
          layer.canvas,
          0,
          0,
          width,
          height,
          0,
          0,
          width,
          height,
        ]);
      }
      expect(provider.createdSurfaces[0]!.resizeCount).toBe(0);
    } finally {
      host.dispose();
    }
  });
  it("retains the scratch across disjoint windows and sheds capacity under pressure", () => {
    const provider = new FakeGraphicsProvider();
    const host = createParagraphRasterHost(document, provider);
    const first = document.createElement("canvas");
    const second = document.createElement("canvas");
    host.prepareBatch(2048, 2048, 6_000_000);
    const layer = host.acquire(first, 1127, 395);
    expect(layer.surface).toMatchObject({ width: 2048, height: 2048 });
    host.release(first);
    host.prepareBatch(2048, 2048, 6_000_000);
    expect(host.acquire(second, 1127, 2048)).toBe(layer);
    expect(provider.createdSurfaces[0]!.resizeCount).toBe(0);
    const output = document.createElement("canvas");
    host.acquire(output, 1588, 2246);
    host.release(output);
    host.prepareBatch(2048, 2048, 6_000_000);
    expect(host.acquire(second, 2048, 2048)).toBe(layer);
    expect(layer.surface).toMatchObject({ width: 2048, height: 2246 });
    expect(provider.createdSurfaces[0]!.resizeCount).toBe(1);
    host.prepareBatch(1024, 2048, 1024 * 2048);
    expect(layer.surface).toMatchObject({ width: 1024, height: 2048 });
    host.release(second);
    host.prepareBatch(0, 0, 0);
    expect(layer.disposed).toBe(true);
    host.dispose();
    expect(provider.createdSurfaces[0]!.disposeCount).toBe(1);
  });

  it("shares one scratch layer across multiple paint canvases and disposes it once", () => {
    const provider = new FakeGraphicsProvider();
    const host = createParagraphRasterHost(document, provider);
    const canvasA = document.createElement("canvas");
    const canvasB = document.createElement("canvas");
    const layerA = host.acquire(canvasA, 10, 20);
    const layerB = host.acquire(canvasB, 30, 40);

    expect(layerB).toBe(layerA);
    expect(layerB.surface).toMatchObject({ width: 30, height: 40 });
    expect(provider.createdSurfaces).toHaveLength(1);

    // Releasing one canvas while another remains active retains the shared scratch surface.
    host.release(canvasA);
    expect(layerA.disposed).toBe(false);

    host.dispose();
    host.dispose();

    expect(provider.createdSurfaces).toHaveLength(1);
    expect(
      provider.createdSurfaces.map((surface) => surface.disposeCount),
    ).toEqual([1]);
    expect(provider.disposed).toBe(false);
    expect(() => host.acquire(document.createElement("canvas"), 1, 1)).toThrow(
      "disposed",
    );
  });

  it("releases a pooled paint canvas layer exactly once and recreates it on reuse", () => {
    const provider = new FakeGraphicsProvider();
    const host = createParagraphRasterHost(document, provider);
    const paintCanvas = document.createElement("canvas");
    const released = host.acquire(paintCanvas, 4_096, 2_048);

    host.release(paintCanvas);
    host.release(paintCanvas);

    expect(released.disposed).toBe(true);
    expect(provider.createdSurfaces[0]?.disposeCount).toBe(1);

    const reused = host.acquire(paintCanvas, 64, 32);
    expect(reused).not.toBe(released);
    expect(provider.createdSurfaces).toHaveLength(2);
    expect(reused.surface).toMatchObject({ width: 64, height: 32 });

    host.dispose();
    expect(provider.createdSurfaces[0]?.disposeCount).toBe(1);
    expect(provider.createdSurfaces[1]?.disposeCount).toBe(1);
  });
});

class FakeGraphicsProvider implements CanvasGraphicsProvider {
  readonly fontRevision = 1;
  readonly createdSurfaces: FakeRasterSurface[] = [];
  disposed = false;

  createParagraph(_input: ParagraphInput): ParagraphArtifact {
    throw new Error("not used");
  }

  createRasterSurface(
    canvas: RasterCanvas,
    width: number,
    height: number,
  ): RasterSurface {
    const surface = new FakeRasterSurface(canvas, width, height);
    this.createdSurfaces.push(surface);
    return surface;
  }

  dispose(): void {
    this.disposed = true;
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

class FakeRasterSurface implements RasterSurface {
  readonly backend = "software" as const;
  readonly canvas: RasterCanvas;
  width: number;
  height: number;
  disposed = false;
  resizeCount = 0;
  clearCount = 0;
  disposeCount = 0;

  constructor(canvas: RasterCanvas, width: number, height: number) {
    this.canvas = canvas;
    this.width = width;
    this.height = height;
  }

  clear(_color: GraphicsColor): void {
    this.clearCount += 1;
  }

  save(): void {}

  restore(): void {}

  concat(_transform: GraphicsAffineTransform): void {}

  clipRect(_rect: GraphicsRect): void {}

  resize(width: number, height: number): void {
    this.resizeCount++;
    this.width = width;
    this.height = height;
  }

  flush(): void {}

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.disposeCount += 1;
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}
