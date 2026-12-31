import { describe, expect, it } from "vitest";

import {
  createBlockBoxGeometry,
  createBlockFlowIndex,
  resolveCanvasBlockBoxStyle,
  stackBlocks,
  compileCanvasPrimitiveDisplayList,
  compileCanvasTargetBackground,
  compileCanvasTargetDisplayList,
  compileParagraphRasterDisplayList,
} from "@soeditor/render-kernel";
import type {
  GraphicsColor,
  RasterSurface,
  BlockLayout,
} from "@soeditor/render-kernel";
import type { ParagraphRasterHost } from "../graphics/paragraph-raster-host.js";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { executeCanvasTargetDisplayList } from "./display-list.js";

describe("accepted target display list", () => {
  it("materializes explicit immutable commands in stable target/placement order", () => {
    const layoutOptions = createDeterministicLayoutOptions({
      contentWidth: 100,
    });
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "block",
          text: "A",
          textRuns: [
            {
              key: "run",
              start: 0,
              end: 1,
              chromeStyle: {
                background: { kind: "solid", color: "#fde68a" },
                border: {
                  paint: { kind: "solid", color: "#92400e" },
                  width: 1,
                  style: "solid",
                },
              },
            },
          ],
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const common = {
      layout,
      cssWidth: 100,
      cssHeight: 40,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: {
        segments: [
          { blockKey: "block", start: 0, end: 1, includesBlockBreak: false },
        ],
      },
      showCaret: false,
    } as const;
    const background = compileCanvasPrimitiveDisplayList({
      ...common,
      pass: "background",
    });
    const foreground = compileCanvasPrimitiveDisplayList({
      ...common,
      pass: "foreground",
    });
    const overlay = compileCanvasPrimitiveDisplayList({
      ...common,
      pass: "overlay",
    });
    const paragraph = compileParagraphRasterDisplayList({
      layout,
      dpr: 1,
      zoom: 1,
    });
    const target = compileCanvasTargetDisplayList({
      origin: {
        targetId: "target",
        rasterId: "tile",
        targetLocalRect: { x: 0, y: 0, width: 100, height: 40 },
        backingWidth: 100,
        backingHeight: 40,
      },
      targetBackground: compileCanvasTargetBackground({
        ...common,
        pass: "background",
      }),
      placements: [
        {
          origin: {
            targetId: "target",
            placementId: "placement",
            fragmentId: "fragment",
            flowId: "flow",
          },
          background,
          paragraph,
          foreground,
          overlay,
        },
      ],
    });

    expect(target.commands.map((command) => command.pass)).toEqual([
      "background",
      "background",
      "content",
      "foreground",
      "overlay",
    ]);
    expect(background.commands.map((command) => command.kind)).toEqual([
      "chrome",
      "fill-rect",
    ]);
    expect(foreground.commands.map((command) => command.kind)).toEqual([
      "chrome",
    ]);
    expect("layout" in background).toBe(false);
    expect("imageResolver" in background).toBe(false);
    expect(Object.isFrozen(target)).toBe(true);

    expect(Object.isFrozen(target.commands)).toBe(true);
    expect(paragraph.commands[0]?.resource).toBe(
      layout.blocks[0]!.paragraphResource!.artifact,
    );
  });

  it("keeps selection below content and routes transient paint to overlay", () => {
    const layoutOptions = createDeterministicLayoutOptions({
      contentWidth: 100,
    });
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "block",
          text: "A",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const paint = {
      layout,
      cssWidth: 100,
      cssHeight: 40,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: { x: 12, y: 2, width: 1, height: 18 },
      selection: {
        segments: [
          { blockKey: "block", start: 0, end: 1, includesBlockBreak: false },
        ],
      },
      preedit: { blockKey: "block", start: 0, end: 1 },
      showCaret: true,
    } as const;
    const background = compileCanvasPrimitiveDisplayList({
      ...paint,
      pass: "background",
    });
    const foreground = compileCanvasPrimitiveDisplayList({
      ...paint,
      pass: "foreground",
    });
    const overlay = compileCanvasPrimitiveDisplayList({
      ...paint,
      pass: "overlay",
    });

    expect(
      background.commands.filter((command) => command.kind === "fill-rect"),
    ).toHaveLength(1);
    expect(
      foreground.commands.filter((command) => command.kind === "fill-rect"),
    ).toHaveLength(0);
    expect(
      overlay.commands
        .filter((command) => command.kind === "fill-rect")
        .map((command) => command.rect),
    ).toEqual([expect.objectContaining({ height: 2 }), paint.caret]);
  });

  it("paints external transient selections and active-edge carets without changing layout", () => {
    const layoutOptions = createDeterministicLayoutOptions({
      contentWidth: 100,
    });
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "block",
          text: "remote",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const paint = {
      layout,
      cssWidth: 100,
      cssHeight: 40,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      transientRangeOverlays: [
        {
          id: "presence\u0000remote-1",
          segments: [
            {
              blockKey: "block",
              start: 0,
              end: 3,
              includesBlockBreak: false,
            },
          ],
          focus: { blockKey: "block", offset: 3 },
          selectionColor: "rgba(255, 0, 0, 0.2)",
          caretColor: "#ff0000",
          label: "Ada",
        },
      ],
      showCaret: false,
    } as const;

    const background = compileCanvasPrimitiveDisplayList({
      ...paint,
      pass: "background",
    });
    const overlay = compileCanvasPrimitiveDisplayList({
      ...paint,
      pass: "overlay",
    });

    expect(
      background.commands.filter(
        (command) =>
          command.kind === "fill-rect" &&
          command.color === "rgba(255, 0, 0, 0.2)",
      ),
    ).toHaveLength(1);
    expect(
      overlay.commands.filter(
        (command) =>
          command.kind === "fill-rect" && command.color === "#ff0000",
      ),
    ).toHaveLength(1);
  });

  it("stops before a stale paragraph command and never invokes its backend", () => {
    const layoutOptions = createDeterministicLayoutOptions({
      contentWidth: 100,
    });
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "block",
          text: "A",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const paint = {
      layout,
      cssWidth: 100,
      cssHeight: 40,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
    } as const;
    const list = compileCanvasTargetDisplayList({
      origin: {
        targetId: "target",
        rasterId: "tile",
        targetLocalRect: { x: 0, y: 0, width: 100, height: 40 },
        backingWidth: 100,
        backingHeight: 40,
      },
      targetBackground: compileCanvasTargetBackground({
        ...paint,
        pass: "background",
      }),
      placements: [
        {
          origin: {
            targetId: "target",
            placementId: "placement",
            fragmentId: "fragment",
            flowId: "flow",
          },
          background: compileCanvasPrimitiveDisplayList({
            ...paint,
            pass: "background",
          }),
          paragraph: compileParagraphRasterDisplayList({
            layout,
            dpr: 1,
            zoom: 1,
          }),
          foreground: compileCanvasPrimitiveDisplayList({
            ...paint,
            pass: "foreground",
          }),
          overlay: compileCanvasPrimitiveDisplayList({
            ...paint,
            pass: "overlay",
          }),
        },
      ],
    });
    const canvas = document.createElement("canvas");
    let authorityChecks = 0;
    let paragraphAcquireCount = 0;

    const completed = executeCanvasTargetDisplayList(list, {
      context: recordingContext(),
      canvas,
      paragraphRasterHost: {
        disposed: false,
        acquire() {
          paragraphAcquireCount += 1;
          throw new Error("stale list must not acquire paragraph backend");
        },
        release() {},
        dispose() {},
        [Symbol.dispose]() {},
      },
      backingWidth: 100,
      backingHeight: 40,
      imageResolver: () => null,
      isOriginCurrent() {
        authorityChecks += 1;
        return authorityChecks < 4;
      },
    });

    expect(completed).toBe(false);
    expect(paragraphAcquireCount).toBe(0);
  });

  it("compiles resolved block box chrome and one shared content clip", () => {
    const layoutOptions = createDeterministicLayoutOptions({
      contentWidth: 100,
    });
    const baseLayout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "boxed",
          text: "A",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const baseBlock = baseLayout.blocks[0]!;
    const contentClip = Object.freeze({
      x: 4,
      y: 4,
      width: 92,
      height: 12,
    });
    const boxedBlock = Object.freeze({
      ...baseBlock,
      box: Object.freeze({
        style: Object.freeze({
          margin: Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 }),
          padding: Object.freeze({ top: 2, right: 2, bottom: 2, left: 2 }),
          border: Object.freeze({
            top: solidStroke("#991b1b", 2),
            right: solidStroke("#9a3412", 2),
            bottom: solidStroke("#854d0e", 2),
            left: solidStroke("#3f6212", 2),
          }),
          background: Object.freeze({
            kind: "solid" as const,
            color: "#fef3c7",
          }),
          borderRadius: 0,
          boxShadows: Object.freeze([
            Object.freeze({
              color: "rgba(0, 0, 0, 0.2)",
              offsetX: 1,
              offsetY: 2,
              blurRadius: 3,
            }),
          ]),
          opacity: 0.8,
          overflow: "clip" as const,
        }),
        marginBox: baseBlock.box.marginBox,
        borderBox: Object.freeze({
          x: 2,
          y: 2,
          width: 96,
          height: 16,
        }),
        paddingBox: contentClip,
        contentBox: Object.freeze({
          x: 6,
          y: 6,
          width: 88,
          height: 8,
        }),
        contentClip,
      }),
    });
    const layout = Object.freeze({
      ...baseLayout,
      blocks: Object.freeze([boxedBlock]),
    });
    const paint = {
      layout,
      cssWidth: 100,
      cssHeight: 40,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: {
        segments: [
          { blockKey: "boxed", start: 0, end: 1, includesBlockBreak: false },
        ],
      },
      showCaret: false,
    } as const;

    const background = compileCanvasPrimitiveDisplayList({
      ...paint,
      pass: "background",
    });
    const foreground = compileCanvasPrimitiveDisplayList({
      ...paint,
      pass: "foreground",
    });
    const paragraph = compileParagraphRasterDisplayList({
      layout,
      dpr: 1,
      zoom: 1,
    });

    expect(
      background.commands
        .filter((command) => command.kind === "chrome")
        .map((command) => command.operation.kind),
    ).toEqual(["box-shadow", "fill"]);
    expect(
      foreground.commands
        .filter((command) => command.kind === "box-border-side")
        .map((command) => command.side),
    ).toEqual(["top", "right", "bottom", "left"]);
    expect(
      background.commands.find((command) => command.kind === "fill-rect")
        ?.contentClip,
    ).toEqual(contentClip);
    expect(paragraph.commands[0]?.contentClip).toEqual(contentClip);
  });

  it("retains outer-shadow commands whose block layout is outside a target slice", () => {
    const layoutOptions = createDeterministicLayoutOptions({
      contentWidth: 100,
      padding: 0,
      blockGap: 0,
      lineHeight: 20,
    });
    const baseLayout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "shadowed",
          text: "A",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const baseBlock = baseLayout.blocks[0]!;
    const block = Object.freeze({
      ...baseBlock,
      box: Object.freeze({
        ...baseBlock.box,
        style: Object.freeze({
          ...baseBlock.box.style,
          boxShadows: Object.freeze([
            Object.freeze({
              color: "rgba(0, 0, 0, 0.2)",
              offsetX: 0,
              offsetY: 20,
              blurRadius: 2,
            }),
          ]),
        }),
      }),
    });
    const layout = Object.freeze({
      ...baseLayout,
      blocks: Object.freeze([block]),
    });
    const sourceRect = Object.freeze({ x: 0, y: 20, width: 100, height: 20 });
    const paint = {
      layout,
      cssWidth: 100,
      cssHeight: 20,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: { segments: [] },
      showCaret: false,
      sourceRect,
      includePaintOverflow: true,
      damage: Object.freeze([
        Object.freeze({ x: 0, y: 20, width: 100, height: 20 }),
      ]),
    } as const;

    const background = compileCanvasPrimitiveDisplayList({
      ...paint,
      pass: "background",
    });
    expect(
      background.commands.filter(
        (command) =>
          command.kind === "chrome" && command.operation.kind === "box-shadow",
      ),
    ).toHaveLength(1);
  });

  it("keeps trailing paint-only damage outside the structural source slice", () => {
    const layoutOptions = createDeterministicLayoutOptions({
      contentWidth: 100,
      padding: 0,
      blockGap: 0,
      lineHeight: 20,
    });
    const layout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "block",
          text: "A",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const background = compileCanvasTargetBackground({
      layout,
      cssWidth: 100,
      cssHeight: 40,
      dpr: 1,
      zoom: 1,
      color: "#111827",
      background: "#ffffff",
      caret: null,
      selection: { segments: [] },
      showCaret: false,
      pass: "background",
      sourceRect: Object.freeze({ x: 0, y: 0, width: 100, height: 20 }),
      includePaintOverflow: true,
      damage: Object.freeze([
        Object.freeze({ x: 0, y: 24, width: 100, height: 6 }),
      ]),
    });

    expect(background.damage).toEqual([{ x: 0, y: 23, width: 101, height: 8 }]);
  });

  it.each([1, 1.25, 1.5])(
    "aligns grid border paint and its fractional clip together at zoom %s",
    (zoom) => {
      for (const dpr of [1, 2]) {
        for (const phase of [0.4, 0.6]) {
          const rect = Object.freeze({
            x: 0.2,
            y: phase,
            width: 20.2,
            height: 62.2,
          });
          const baseBox = createBlockBoxGeometry(
            resolveCanvasBlockBoxStyle({
              background: { kind: "solid", color: "#aabbcc" },
            }),
            rect.width,
            rect.height,
          );
          const box = Object.freeze({
            ...baseBox,
            marginBox: rect,
            borderBox: rect,
            paddingBox: rect,
            contentBox: rect,
            fragmentPaint: Object.freeze({
              sourceRect: rect,
              fragmentRect: rect,
              contentRect: rect,
              clipRect: rect,
              blockStart: "source" as const,
              blockEnd: "source" as const,
            }),
          });
          const intrinsic = {
            key: "grid",
            type: "grid",
            text: "",
            box,
            textNodeKeys: [],
            textNodeRanges: [],
          };
          const block: BlockLayout = {
            ...intrinsic,
            intrinsic,
            lines: [],
            grid: {
              width: rect.width,
              height: rect.height,
              columnOffsets: [0, rect.width],
              rowOffsets: [0, rect.height],
              borderColor: "#334455",
              cells: [
                {
                  source: { key: "cell", row: 0, column: 0 },
                  rect,
                  contentRect: rect,
                  blocks: [],
                },
              ],
            },
          };
          const empty = stackBlocks(
            [],
            createDeterministicLayoutOptions({ contentWidth: 100 }),
          );
          const layout = {
            ...empty,
            height: 100,
            blocks: [block],
            blockIndex: createBlockFlowIndex([block]),
          };
          const common = {
            layout,
            cssWidth: 100 * zoom,
            cssHeight: 100 * zoom,
            dpr,
            zoom,
            color: "#111827",
            background: "#fff",
            caret: null,
            selection: null,
            showCaret: false,
            sourceToTargetMatrix: { a: 1, b: 0, c: 0, d: 1, e: 4, f: 8 },
            targetClip: {
              x: rect.x + 4,
              y: rect.y + 8,
              width: rect.width,
              height: rect.height,
            },
          } as const;
          const foreground = compileCanvasPrimitiveDisplayList({
            ...common,
            pass: "foreground",
          });
          expect(
            foreground.commands.every(
              (command) =>
                command.kind === "fill-rect" &&
                command.rasterAlignment === "device-pixel",
            ),
          ).toBe(true);
          const before = JSON.stringify(foreground.commands);
          const scale = dpr * zoom;
          const backingSize = 100 * scale;
          const targetInput = {
            origin: {
              targetId: "target",
              rasterId: "tile",
              targetLocalRect: { x: 0, y: 0, width: 100, height: 100 },
              backingWidth: backingSize,
              backingHeight: backingSize,
            },
            targetBackground: compileCanvasTargetBackground({
              ...common,
              pass: "background",
            }),
            placements: [
              {
                origin: {
                  targetId: "target",
                  placementId: "body",
                  fragmentId: "fragment",
                  flowId: "flow",
                },
                background: compileCanvasPrimitiveDisplayList({
                  ...common,
                  pass: "background",
                }),
                paragraph: compileParagraphRasterDisplayList({
                  layout: empty,
                  dpr,
                  zoom,
                }),
                foreground,
                overlay: compileCanvasPrimitiveDisplayList({
                  ...common,
                  pass: "overlay",
                }),
              },
            ],
          };
          const list = compileCanvasTargetDisplayList(targetInput);
          type Rect = Readonly<{
            x: number;
            y: number;
            width: number;
            height: number;
          }>;
          let clip: Rect | undefined;
          let targetClip: Rect | undefined;
          const fills: Array<{
            rect: Rect;
            clip: Rect | undefined;
            targetClip: Rect | undefined;
          }> = [];
          const ordinaryFills: Array<{
            clip: Rect | undefined;
            targetClip: Rect | undefined;
          }> = [];
          const context = Object.assign(recordingContext(), {
            roundRect(x: number, y: number, width: number, height: number) {
              targetClip = { x, y, width, height };
            },
            rect(x: number, y: number, width: number, height: number) {
              clip = { x, y, width, height };
            },
            fillRect(
              this: CanvasRenderingContext2D,
              x: number,
              y: number,
              width: number,
              height: number,
            ) {
              if (this.fillStyle === "#334455")
                fills.push({ rect: { x, y, width, height }, clip, targetClip });
              if (this.fillStyle === "#aabbcc")
                ordinaryFills.push({ clip, targetClip });
            },
          });
          expect(
            executeCanvasTargetDisplayList(list, {
              context,
              canvas: document.createElement("canvas"),
              paragraphRasterHost: emptyParagraphHost(),
              backingWidth: backingSize,
              backingHeight: backingSize,
              imageResolver: () => null,
              isOriginCurrent: () => true,
            }),
          ).toBe(true);
          expect(fills).toHaveLength(4);
          expect(ordinaryFills).toHaveLength(1);
          expect(ordinaryFills[0]!.targetClip).toEqual(common.targetClip);
          expect(ordinaryFills[0]!.clip).toEqual(rect);
          const device = (value: number, translation = 0) =>
            Math.round((value + translation) * scale * 1e9) / 1e9;
          for (const fill of fills) {
            expect(fill.clip).toBeDefined();
            const sourceClip = fill.clip!;
            expect(fill.targetClip).toBeDefined();
            expect(device(fill.targetClip!.y)).toBe(
              Math.round((phase + 8) * scale),
            );
            expect(device(fill.targetClip!.y + fill.targetClip!.height)).toBe(
              Math.round((phase + 62.2 + 8) * scale),
            );
            expect(device(fill.rect.y, 8)).toBeGreaterThanOrEqual(
              device(fill.targetClip!.y),
            );
            expect(
              device(fill.rect.y + fill.rect.height, 8),
            ).toBeLessThanOrEqual(
              device(fill.targetClip!.y + fill.targetClip!.height),
            );
            expect(device(sourceClip.y, 8)).toBe(
              Math.round((phase + 8) * scale),
            );
            expect(device(sourceClip.y + sourceClip.height, 8)).toBe(
              Math.round((phase + 62.2 + 8) * scale),
            );
            for (const value of [
              device(fill.rect.x, 4),
              device(fill.rect.y, 8),
              device(fill.rect.width),
              device(fill.rect.height),
            ])
              expect(Number.isInteger(value)).toBe(true);
            expect(fill.rect.x + 1e-9).toBeGreaterThanOrEqual(sourceClip.x);
            expect(fill.rect.y + 1e-9).toBeGreaterThanOrEqual(sourceClip.y);
            expect(fill.rect.x + fill.rect.width).toBeLessThanOrEqual(
              sourceClip.x + sourceClip.width + 1e-9,
            );
            expect(fill.rect.y + fill.rect.height).toBeLessThanOrEqual(
              sourceClip.y + sourceClip.height + 1e-9,
            );
          }
          expect(JSON.stringify(foreground.commands)).toBe(before);
          expect(block.grid!.rowOffsets).toEqual([0, 62.2]);
          expect(block.box.fragmentPaint!.clipRect).toBe(rect);
          if (zoom === 1 && dpr === 1 && phase === 0.4) {
            const fallback = compileCanvasPrimitiveDisplayList({
              ...common,
              sourceToTargetMatrix: { a: 2, b: 0, c: 0, d: 3, e: 4, f: 8 },
              pass: "foreground",
            });
            const fallbackList = compileCanvasTargetDisplayList({
              ...targetInput,
              placements: targetInput.placements.map((placement) => ({
                ...placement,
                foreground: fallback,
              })),
            });
            fills.length = 0;
            expect(
              executeCanvasTargetDisplayList(fallbackList, {
                context,
                canvas: document.createElement("canvas"),
                paragraphRasterHost: emptyParagraphHost(),
                backingWidth: backingSize,
                backingHeight: backingSize,
                imageResolver: () => null,
                isOriginCurrent: () => true,
              }),
            ).toBe(true);
            expect(fills.map((fill) => fill.rect)).toEqual(
              fallback.commands.flatMap((command) =>
                command.kind === "fill-rect" ? [command.rect] : [],
              ),
            );
            for (const fill of fills) {
              expect(fill.targetClip).toEqual(common.targetClip);
              expect(fill.clip).toEqual(rect);
            }
          }
        }
      }
    },
  );
});

function solidStroke(color: string, width: number) {
  return Object.freeze({
    paint: Object.freeze({ kind: "solid" as const, color }),
    width,
    style: "solid" as const,
  });
}

function recordingContext(): CanvasRenderingContext2D {
  return {
    fillStyle: "",
    setTransform() {},
    clearRect() {},
    fillRect() {},
    save() {},
    restore() {},
    beginPath() {},
    roundRect() {},
    clip() {},
    drawImage() {},
  } as unknown as CanvasRenderingContext2D;
}

function emptyParagraphHost(): ParagraphRasterHost {
  const surface = {
    backend: "software",
    canvas: { width: 1, height: 1 },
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
  } as unknown as RasterSurface;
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
