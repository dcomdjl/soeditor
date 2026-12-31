import { describe, expect, it, vi } from "vitest";
import type {
  CanvasNonTextDisplayCommand,
  CanvasTargetDisplayList,
  GraphicsAffineTransform,
  GraphicsColor,
  GraphicsRect,
  ParagraphArtifact,
  RasterCanvas,
  RasterSurface,
} from "@soeditor/render-kernel";
import { executeCanvasTargetDisplayList } from "./display-list.js";
import {
  executeCanvasTargetDisplayListOnSurface,
  supportsUnifiedRasterSurfaceExecution,
} from "./raster-surface-display-list.js";

class RecordingRasterSurface implements RasterSurface {
  readonly backend = "webgl" as const;
  readonly canvas: RasterCanvas = { width: 400, height: 600 };
  readonly width = 400;
  readonly height = 600;
  disposed = false;
  readonly ops: string[] = [];

  clear(_color: GraphicsColor): void {
    this.ops.push("clear");
  }
  save(): void {
    this.ops.push("save");
  }
  restore(): void {
    this.ops.push("restore");
  }
  concat(_transform: GraphicsAffineTransform): void {
    this.ops.push("concat");
  }
  clipRect(_rect: GraphicsRect): void {
    this.ops.push("clipRect");
  }
  fillRect(rect: GraphicsRect, _color: GraphicsColor): void {
    this.ops.push(`fillRect(${rect.x},${rect.y},${rect.width},${rect.height})`);
  }
  strokeRect(
    rect: GraphicsRect,
    _color: GraphicsColor,
    lineWidth: number,
  ): void {
    this.ops.push(`strokeRect(${rect.x},${rect.y},${lineWidth})`);
  }
  drawLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    _color: GraphicsColor,
    lineWidth: number,
  ): void {
    this.ops.push(`drawLine(${x1},${y1},${x2},${y2},${lineWidth})`);
  }
  fillRoundedRect(): void {
    this.ops.push("fillRoundedRect");
  }
  strokeRoundedRect(): void {
    this.ops.push("strokeRoundedRect");
  }
  clipRoundedRect(): void {
    this.ops.push("clipRoundedRect");
  }
  drawPath(
    commands: readonly unknown[],
    fill?: unknown,
    stroke?: unknown,
  ): void {
    this.ops.push(
      `drawPath(${commands.length},${fill !== undefined ? "fill" : "none"},${stroke !== undefined ? "stroke" : "none"})`,
    );
  }
  drawBoxShadow(): void {
    this.ops.push("drawBoxShadow");
  }
  drawImageSource(): boolean {
    this.ops.push("drawImageSource");
    return true;
  }
  resize(): void {}
  flush(): void {
    this.ops.push("flush");
  }
  dispose(): void {
    this.disposed = true;
  }
  [Symbol.dispose](): void {
    this.dispose();
  }
}

describe("executeCanvasTargetDisplayListOnSurface", () => {
  it("clips unified paragraphs in target, source and damage order without clearing the target", () => {
    const surface = new RecordingRasterSurface();
    const clip = vi.spyOn(surface, "clipRect");
    const matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: -100 };
    const targetClip = { x: 0, y: 0, width: 100, height: 80 };
    const sourceRect = { ...targetClip, y: 100 };
    const damage = { ...sourceRect, y: 120, height: 20 };
    const contentClip = { ...damage, width: 80 };
    const paint = vi.fn();
    const resource = {
      paint,
      disposed: false,
      id: "text",
    } as unknown as ParagraphArtifact;
    const list: CanvasTargetDisplayList = {
      kind: "canvas-target-display-list",
      origin: {
        targetId: "page",
        rasterId: "page",
        targetLocalRect: targetClip,
        backingWidth: 200,
        backingHeight: 160,
      },
      commands: [
        {
          kind: "paragraph",
          pass: "content",
          zOrder: 1,
          placementIndex: 0,
          placementOrigin: {
            targetId: "page",
            placementId: "body",
            fragmentId: "body",
            flowId: "body",
          },
          displayList: {
            kind: "paragraph-raster-display-list",
            scale: 2,
            targetClip,
            sourceRect,
            sourceToTargetMatrix: matrix,
            damage: [damage],
            commands: [
              {
                kind: "paragraph",
                resource,
                x: 0,
                y: 100,
                bounds: { ...damage, y: 100 },
              },
              {
                kind: "paragraph",
                resource,
                x: 0,
                y: 120,
                bounds: damage,
                contentClip,
              },
              {
                kind: "paragraph",
                resource,
                x: 0,
                y: 120,
                bounds: damage,
                imageFallbackKey: "loaded",
              },
            ],
          },
        },
      ],
    };
    expect(executeCanvasTargetDisplayListOnSurface(list, surface)).toBe(true);
    expect(clip.mock.calls).toEqual([
      [targetClip],
      [sourceRect],
      [damage],
      [contentClip],
    ]);
    expect(surface.ops).toEqual([
      "save",
      "concat",
      "clipRect",
      "concat",
      "clipRect",
      "save",
      "clipRect",
      "save",
      "clipRect",
      "restore",
      "restore",
      "restore",
      "flush",
    ]);
    expect(paint).toHaveBeenCalledExactlyOnceWith(surface, 0, 120);

    surface.ops.length = 0;
    let current = true;
    paint.mockImplementationOnce(() => {
      current = false;
    });
    expect(
      executeCanvasTargetDisplayListOnSurface(list, surface, {
        isOriginCurrent: () => current,
      }),
    ).toBe(false);
    expect(surface.ops).not.toContain("flush");
    expect(surface.ops.at(-1)).toBe("restore");

    Object.assign(resource, { disposed: true });
    expect(() =>
      executeCanvasTargetDisplayListOnSurface(list, surface),
    ).toThrow("resource text is disposed");
    expect(surface.ops.at(-1)).toBe("restore");
  });

  it("uses the same cropped images, clamped corner radii and aligned edges as Canvas2D", () => {
    const surface: RasterSurface = new RecordingRasterSurface();
    const source = {} as CanvasImageSource;
    const image = { source, naturalWidth: 160, naturalHeight: 90 };
    const rect = { x: 10, y: 20, width: 80, height: 60 };
    const borderRadius = {
      topLeft: 0,
      topRight: 5,
      bottomRight: 100,
      bottomLeft: 1,
    };
    const primitives: CanvasNonTextDisplayCommand[] = [
      ...(["fill", "contain", "cover"] as const).map((fit) => ({
        kind: "image" as const,
        src: "image",
        fallbackKey: "image",
        fit,
        rect,
        borderRadius,
      })),
      ...(["top", "right", "bottom", "left"] as const).map((side) => ({
        kind: "box-border-side" as const,
        side,
        rect,
        borderRadius,
        opacity: 1,
        stroke: {
          width: 1.3,
          rasterAlignment: "device-pixel" as const,
          paint: { kind: "solid" as const, color: "#111111" },
        },
      })),
      {
        kind: "chrome",
        operation: {
          kind: "box-shadow",
          rect,
          borderRadius,
          opacity: 1,
          shadow: {
            color: "#111111",
            offsetX: 0,
            offsetY: 2,
            blurRadius: 3,
            spreadRadius: 2,
          },
        },
      },
    ];
    const list: CanvasTargetDisplayList = {
      kind: "canvas-target-display-list",
      origin: {
        targetId: "page",
        rasterId: "page",
        targetLocalRect: rect,
        backingWidth: 400,
        backingHeight: 600,
      },
      commands: [
        {
          kind: "canvas-primitives",
          pass: "background",
          placementIndex: 0,
          zOrder: 1,
          placementOrigin: {
            targetId: "page",
            placementId: "body",
            fragmentId: "body",
            flowId: "body",
          },
          displayList: {
            kind: "canvas-primitive-display-list",
            pass: "background",
            scale: 2,
            commands: primitives,
          },
        },
      ],
    };
    const drawImageSource = vi.fn<
      NonNullable<RasterSurface["drawImageSource"]>
    >(() => true);
    const clipRoundedRect =
      vi.fn<NonNullable<RasterSurface["clipRoundedRect"]>>();
    const drawLine = vi.fn<NonNullable<RasterSurface["drawLine"]>>();
    const drawBoxShadow = vi.fn<NonNullable<RasterSurface["drawBoxShadow"]>>();
    Object.assign(surface, {
      drawImageSource,
      clipRoundedRect,
      drawLine,
      drawBoxShadow,
    });
    expect(
      executeCanvasTargetDisplayListOnSurface(list, surface, {
        imagesByFallbackKey: new Map([["image", image]]),
      }),
    ).toBe(true);
    const context = {
      setTransform() {},
      save() {},
      restore() {},
      beginPath() {},
      clip() {},
      stroke() {},
      rect() {},
      fill() {},
      shadowColor: "",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      roundRect: vi.fn(),
      drawImage: vi.fn(),
      lineWidth: 0,
    };
    expect(
      executeCanvasTargetDisplayList(list, {
        context: context as unknown as CanvasRenderingContext2D,
        canvas: {} as HTMLCanvasElement,
        paragraphRasterHost: {
          disposed: false,
          acquire() {
            throw new Error("unexpected paragraph");
          },
          release() {},
          dispose() {},
          [Symbol.dispose]() {},
        },
        backingWidth: 400,
        backingHeight: 600,
        imageResolver: () => image,
        isOriginCurrent: () => true,
      }),
    ).toBe(true);
    expect(context.drawImage.mock.calls).toEqual([
      [source, 10, 20, 80, 60],
      [source, 10, 27.5, 80, 45],
      [source, 20, 0, 120, 90, 10, 20, 80, 60],
    ]);
    expect(
      drawImageSource.mock.calls.map(([, src, dst]) => [src, dst]),
    ).toEqual([
      [{ x: 0, y: 0, width: 160, height: 90 }, rect],
      [
        { x: 0, y: 0, width: 160, height: 90 },
        { ...rect, y: 27.5, height: 45 },
      ],
      [{ x: 20, y: 0, width: 120, height: 90 }, rect],
    ]);
    const expected = [0, 5, 30, 1];
    expect(clipRoundedRect.mock.calls.map(([, radii]) => radii)).toEqual([
      expected,
      expected,
      expected,
    ]);
    expect(context.roundRect.mock.calls.map((call) => call[4])).toEqual([
      expected,
      expected,
      expected,
      expected,
      [0, 7, 32, 2.75],
    ]);
    expect(drawBoxShadow.mock.calls[0]![0]).toMatchObject({
      clipOut: { rect, radii: expected },
      caster: {
        rect: { x: 8, y: 18, width: 84, height: 64 },
        radii: [0, 7, 32, 2.75],
      },
    });
    expect(context.lineWidth).toBe(1.5);
    expect(
      drawLine.mock.calls.map(([x1, y1, x2, y2, , width]) => [
        x1,
        y1,
        x2,
        y2,
        width,
      ]),
    ).toEqual([
      [10, 20.75, 85, 20.75, 1.5],
      [89.25, 25, 89.25, 50, 1.5],
      [11, 79.25, 60, 79.25, 1.5],
      [10.75, 20, 10.75, 79, 1.5],
    ]);
    expect(context.moveTo.mock.calls).toEqual(
      drawLine.mock.calls.map(([x, y]) => [x, y]),
    );
    expect(context.lineTo.mock.calls).toEqual(
      drawLine.mock.calls.map(([, , x, y]) => [x, y]),
    );
  });

  it("paints background, primitives, SkParagraph text, and foreground on one RasterSurface without Canvas2D", () => {
    const surface = new RecordingRasterSurface();
    expect(supportsUnifiedRasterSurfaceExecution(surface)).toBe(true);

    const paintParagraph = vi.fn(
      (target: RasterSurface, x: number, y: number) => {
        (target as RecordingRasterSurface).ops.push(`paragraph(${x},${y})`);
      },
    );
    const fakeParagraph = {
      paint: paintParagraph,
    } as unknown as ParagraphArtifact;

    const placementOrigin = {
      targetId: "page-0",
      placementId: "body-0",
      fragmentId: "frag-0",
      flowId: "body",
    };

    const displayList: CanvasTargetDisplayList = {
      kind: "canvas-target-display-list",
      origin: {
        targetId: "page-0",
        rasterId: "page-0",
        targetLocalRect: { x: 0, y: 0, width: 200, height: 300 },
        backingWidth: 400,
        backingHeight: 600,
      },
      commands: [
        {
          kind: "target-background",
          pass: "background",
          zOrder: 0,
          width: 200,
          height: 300,
          scale: 2,
          background: "#ffffff",
          border: {
            width: 1,
            color: "#cccccc",
            rect: { x: 0, y: 0, width: 200, height: 300 },
          },
        },
        {
          kind: "canvas-primitives",
          pass: "background",
          placementIndex: 0,
          placementOrigin,
          zOrder: 1,
          displayList: {
            kind: "canvas-primitive-display-list",
            pass: "background",
            scale: 2,
            commands: [
              {
                kind: "fill-rect",
                rect: { x: 10, y: 20, width: 80, height: 30 },
                color: "#eeeeee",
              },
              {
                kind: "box-border-side",
                side: "bottom",
                rect: { x: 10, y: 20, width: 80, height: 30 },
                stroke: {
                  paint: { kind: "solid", color: "#333333" },
                  width: 2,
                  style: "solid",
                },
                borderRadius: 0,
                opacity: 1,
              },
            ],
          },
        },
        {
          kind: "paragraph",
          pass: "content",
          placementIndex: 0,
          placementOrigin,
          zOrder: 2,
          displayList: {
            kind: "paragraph-raster-display-list",
            scale: 2,
            commands: [
              {
                kind: "paragraph",
                resource: fakeParagraph,
                x: 12,
                y: 24,
                bounds: { x: 12, y: 24, width: 80, height: 20 },
              },
            ],
          },
        },
        {
          kind: "target-foreground",
          pass: "foreground",
          zOrder: 3,
          width: 200,
          height: 300,
          scale: 2,
          decorations: [
            {
              rect: { x: 12, y: 24, width: 2, height: 18 },
              color: "#0066ff",
              layer: "foreground",
            },
          ],
        },
      ],
    };

    const ok = executeCanvasTargetDisplayListOnSurface(displayList, surface);
    expect(ok).toBe(true);
    expect(paintParagraph).toHaveBeenCalledTimes(1);
    expect(surface.ops).toContain("fillRect(0,0,201,301)");
    expect(surface.ops).toContain("strokeRect(0.5,0.5,1)");
    expect(surface.ops).toContain("fillRect(10,20,80,30)");
    expect(surface.ops).toContain("drawLine(10,49,90,49,2)");
    expect(surface.ops).toContain("paragraph(12,24)");
    expect(surface.ops).toContain("fillRect(12,24,2,18)");
    expect(surface.ops.at(-1)).toBe("flush");
  });

  it("executes chrome (box-shadow, gradient fill, dashed stroke), vectors, and rounded images on one RasterSurface", () => {
    const surface = new RecordingRasterSurface();
    const placementOrigin = {
      targetId: "page-0",
      placementId: "body-0",
      fragmentId: "frag-0",
      flowId: "body",
    };
    const fakeSource = { id: "img" } as unknown as CanvasImageSource;
    const displayList: CanvasTargetDisplayList = {
      kind: "canvas-target-display-list",
      origin: {
        targetId: "page-0",
        rasterId: "page-0",
        targetLocalRect: { x: 0, y: 0, width: 200, height: 300 },
        backingWidth: 400,
        backingHeight: 600,
      },
      commands: [
        {
          kind: "canvas-primitives",
          pass: "background",
          placementIndex: 0,
          placementOrigin,
          zOrder: 1,
          displayList: {
            kind: "canvas-primitive-display-list",
            pass: "background",
            scale: 1,
            commands: [
              {
                kind: "chrome",
                operation: {
                  kind: "box-shadow",
                  rect: { x: 10, y: 10, width: 60, height: 24 },
                  borderRadius: 4,
                  opacity: 1,
                  shadow: {
                    color: "rgba(0, 0, 0, 0.25)",
                    offsetX: 0,
                    offsetY: 2,
                    blurRadius: 6,
                  },
                },
              },
              {
                kind: "chrome",
                operation: {
                  kind: "fill",
                  rect: { x: 10, y: 10, width: 60, height: 24 },
                  borderRadius: 4,
                  opacity: 1,
                  paint: {
                    kind: "linear-gradient",
                    from: { x: 0, y: 0 },
                    to: { x: 1, y: 0 },
                    stops: [
                      { offset: 0, color: "#2563eb" },
                      { offset: 1, color: "#1d4ed8" },
                    ],
                  },
                },
              },
              {
                kind: "chrome",
                operation: {
                  kind: "stroke",
                  rect: { x: 10, y: 10, width: 60, height: 24 },
                  borderRadius: 4,
                  opacity: 1,
                  stroke: {
                    paint: { kind: "solid", color: "#0f172a" },
                    width: 1,
                    style: "dashed",
                  },
                },
              },
              {
                kind: "vector",
                operation: {
                  kind: "vector-primitive",
                  rect: { x: 14, y: 14, width: 16, height: 16 },
                  primitive: {
                    kind: "path",
                    commands: [
                      { kind: "move-to", x: 0.2, y: 0.5 },
                      { kind: "line-to", x: 0.45, y: 0.75 },
                      { kind: "line-to", x: 0.8, y: 0.25 },
                    ],
                    stroke: {
                      paint: { kind: "solid", color: "#ffffff" },
                      width: 2,
                      lineCap: "round",
                    },
                  },
                },
              },
              {
                kind: "image",
                src: "https://example.test/img.png",
                fallbackKey: "img-1",
                rect: { x: 20, y: 50, width: 100, height: 80 },
                fit: "contain",
                borderRadius: 8,
              },
            ],
          },
        },
      ],
    };

    const ok = executeCanvasTargetDisplayListOnSurface(displayList, surface, {
      imagesByFallbackKey: new Map([
        [
          "img-1",
          {
            source: fakeSource,
            naturalWidth: 200,
            naturalHeight: 100,
            release: () => undefined,
          },
        ],
      ]),
    });
    expect(ok).toBe(true);
    expect(surface.ops).toContain("drawBoxShadow");
    expect(surface.ops).toContain("drawPath(10,fill,none)");
    expect(surface.ops).toContain("drawPath(10,none,stroke)");
    expect(surface.ops).toContain("drawPath(3,none,stroke)");
    expect(surface.ops).toContain("clipRoundedRect");
    expect(surface.ops).toContain("drawImageSource");
  });
});
