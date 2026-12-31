import { describe, expect, it } from "vitest";

import type { ParagraphRasterLayer } from "../graphics/paragraph-raster-host.js";
import {
  createBlockFlowIndex,
  canvasBlocksIntersectingPaintRect,
  compileParagraphRasterDisplayList,
  paragraphRasterDamageForBlockChange,
  paragraphRasterPaintBoundsForBlock,
} from "@soeditor/render-kernel";
import type {
  GraphicsAffineTransform,
  GraphicsColor,
  GraphicsRect,
  ParagraphArtifact,
  RasterCanvas,
  RasterSurface,
  ParagraphIntrinsicLayout,
  BlockLayout,
  DocumentLayout,
} from "@soeditor/render-kernel";
import { paintParagraphRasterPlacement } from "./paragraph-raster-pass.js";

describe("paragraph raster pass", () => {
  it("includes paragraph shadow overflow in block paint bounds", () => {
    const events: string[] = [];
    const shadowed = paragraph("shadowed", events);
    Object.assign(shadowed, {
      paintBounds: Object.freeze({
        x: -4,
        y: -30,
        width: 80,
        height: 75,
      }),
    });

    expect(
      paragraphRasterPaintBoundsForBlock(block("shadowed", shadowed, 10, 60)),
    ).toEqual({
      x: 6,
      y: 30,
      width: 104,
      height: 75,
    });

    expect(
      paragraphRasterDamageForBlockChange(
        block("shadowed", shadowed, 10, 60),
        block("shadowed", paragraph("without-shadow", events), 10, 60),
      ),
    ).toEqual({
      x: 6,
      y: 30,
      width: 104,
      height: 75,
    });
  });

  it("recursively paints block, marker and nested grid paragraphs", () => {
    const events: string[] = [];
    const surface = new FakeRasterSurface(events);
    const top = block("top", paragraph("top", events), 10, 5, {
      marker: marker(paragraph("top-marker", events), 2, 5),
    });
    const nested = block("nested", paragraph("nested", events), 20, 40, {
      marker: marker(paragraph("nested-marker", events), 12, 40),
      grid: grid([block("deep", paragraph("deep", events), 40, 70)]),
    });
    const gridBlock = block("grid", undefined, 0, 30, {
      grid: grid([nested]),
    });
    paintParagraphRasterPlacement({
      target: surface,
      layout: documentLayout([top, gridBlock]),
      dpr: 1,
      zoom: 1,
    });

    expect(events.filter((event) => event.startsWith("paint:"))).toEqual([
      "paint:top:10:5",
      "paint:top-marker:2:5",
      "paint:nested:20:40",
      "paint:nested-marker:12:40",
      "paint:deep:40:70",
    ]);
    expect(surface.flushCount).toBe(1);
    expect(surface.disposeCount).toBe(0);
  });

  it("keeps vector markers out of the glyph raster pass", () => {
    const events: string[] = [];
    const surface = new FakeRasterSurface(events);
    const visualMarker = marker(paragraph("vector-marker", events), 2, 5);
    Object.assign(visualMarker, {
      visual: Object.freeze({
        kind: "vector",
        fallbackText: "visual",
        width: 12,
        height: 12,
        primitives: Object.freeze([]),
      }),
    });

    paintParagraphRasterPlacement({
      target: surface,
      layout: documentLayout([
        block("vector", paragraph("content", events), 10, 5, {
          marker: visualMarker,
        }),
      ]),
      dpr: 1,
      zoom: 1,
    });

    expect(events.filter((event) => event.startsWith("paint:"))).toEqual([
      "paint:content:10:5",
    ]);
  });

  it("paints atom text/grid and conditionally paints image fallback paragraphs", () => {
    const events: string[] = [];
    const surface = new FakeRasterSurface(events);
    const atomText = paragraph("atom-text", events);
    const imageAlt = paragraph("image-alt", events);
    const gridCell = paragraph("grid-cell", events);
    const atom = {
      key: "atom",
      rect: { x: 100, y: 20, width: 80, height: 30 },
      visualOrigin: { x: 100, y: 20 },
      visualLayout: {
        width: 80,
        height: 30,
        parts: [
          {
            kind: "text",
            source: { kind: "text", text: "source" },
            rect: { x: 0, y: 0, width: 20, height: 20 },
            paragraph: atomText,
            paragraphOrigin: { x: 1, y: 2 },
            paragraphResource: resource(atomText),
          },
          {
            kind: "image",
            source: {
              kind: "image",
              src: "/transparent.png",
              alt: "ALT",
              width: 30,
              height: 30,
            },
            fallbackKey: "atom:image-alt",
            rect: { x: 20, y: 0, width: 30, height: 30 },
            fallback: {
              paragraph: imageAlt,
              paragraphOrigin: { x: 20, y: 5 },
              paragraphResource: resource(imageAlt),
            },
          },
          {
            kind: "grid",
            source: {
              kind: "grid",
              fallbackText: "cell",
              columnWidths: [30],
              rowHeights: [20],
              cells: [{ row: 0, column: 0, text: "cell" }],
            },
            rect: { x: 50, y: 0, width: 30, height: 20 },
            cells: [
              {
                source: { row: 0, column: 0, text: "cell" },
                rect: { x: 50, y: 0, width: 30, height: 20 },
                paragraph: gridCell,
                paragraphOrigin: { x: 52, y: 3 },
                paragraphResource: resource(gridCell),
              },
            ],
          },
        ],
      },
    } as unknown as NonNullable<BlockLayout["atomRuns"]>[number];
    const layout = documentLayout([
      {
        ...block("owner", undefined, 0, 0),
        atomRuns: [atom],
      } as BlockLayout,
    ]);

    // A resolved transparent image suppresses alt; only real atom text/cells
    // enter the paragraph layer.
    paintParagraphRasterPlacement({
      target: surface,
      layout,
      dpr: 1,
      zoom: 1,
    });
    expect(events.filter((event) => event.startsWith("paint:"))).toEqual([
      "paint:atom-text:101:22",
      "paint:grid-cell:152:23",
    ]);

    events.length = 0;
    const replacement = paragraph("replacement", events);
    paintParagraphRasterPlacement({
      target: surface,
      layout,
      dpr: 1,
      zoom: 1,
      imageFallbackKeys: new Set(["atom:image-alt"]),
      atomTextOverlays: [
        {
          atomKey: "atom",
          paragraph: replacement,
          resource: resource(replacement).artifact,
          x: 101,
          y: 22,
          bounds: { x: 100, y: 20, width: 20, height: 20 },
        },
      ],
    });
    expect(events.filter((event) => event.startsWith("paint:"))).toEqual([
      "paint:image-alt:120:25",
      "paint:grid-cell:152:23",
      "paint:replacement:101:22",
    ]);
  });

  it("applies device scale, target clip, scene transform and source clip in order", () => {
    const events: string[] = [];
    const surface = new FakeRasterSurface(events);
    const matrix = {
      a: 2,
      b: 0.25,
      c: 0.5,
      d: 3,
      e: 11,
      f: 13,
    };

    paintParagraphRasterPlacement({
      target: surface,
      layout: documentLayout([
        block("visible", paragraph("visible", events), 5, 6),
        block("culled", paragraph("culled", events), 5, 200),
      ]),
      dpr: 2,
      zoom: 1.5,
      sourceRect: { x: 0, y: 0, width: 100, height: 50 },
      sourceToTargetMatrix: matrix,
      targetClip: { x: 10, y: 12, width: 80, height: 40 },
    });

    expect(events).toEqual([
      "clear:0:0:0:0",
      "save",
      "concat:3:0:0:3:0:0",
      "clip:10:12:80:40",
      "concat:2:0.25:0.5:3:11:13",
      "clip:0:0:100:50",
      "paint:visible:5:6",
      "restore",
      "flush",
    ]);
  });

  it("reuses the paint interval index instead of traversing non-visible top-level blocks", () => {
    const events: string[] = [];
    const paragraphReads = Array.from({ length: 600 }, () => 0);
    const blocks = paragraphReads.map((_, index) => {
      const paragraphLayout = paragraph(`block-${index}`, events);
      const tracked = block(`block-${index}`, paragraphLayout, 0, index * 30);
      Object.defineProperty(tracked, "paragraph", {
        enumerable: true,
        get() {
          paragraphReads[index] = paragraphReads[index]! + 1;
          return paragraphLayout;
        },
      });
      return tracked;
    });
    const layout = documentLayout(blocks);
    const sourceRect = Object.freeze({
      x: 0,
      y: 300 * 30,
      width: 100,
      height: 20,
    });

    // Flow/paint bounds are accepted-layout state and are normally warmed by
    // composition. Reset the counters to isolate placement compilation.
    canvasBlocksIntersectingPaintRect(layout, sourceRect);
    paragraphReads.fill(0);

    const sourceList = compileParagraphRasterDisplayList({
      layout,
      dpr: 1,
      zoom: 1,
      sourceRect,
    });
    expect(sourceList.commands.map((command) => command.resource.id)).toEqual([
      "block-300",
    ]);
    expect(paragraphReads[300]).toBeGreaterThan(0);
    expect(
      paragraphReads.reduce(
        (count, reads, index) => count + (index === 300 ? 0 : reads),
        0,
      ),
    ).toBe(0);

    paragraphReads.fill(0);
    const damageList = compileParagraphRasterDisplayList({
      layout,
      dpr: 1,
      zoom: 1,
      sourceRect: { x: 0, y: 0, width: 100, height: layout.height },
      damage: [{ x: 5, y: 450 * 30 + 2, width: 10, height: 5 }],
    });
    expect(damageList.commands.map((command) => command.resource.id)).toEqual([
      "block-450",
    ]);
    expect(paragraphReads[450]).toBeGreaterThan(0);
    expect(
      paragraphReads.reduce(
        (count, reads, index) => count + (index === 450 ? 0 : reads),
        0,
      ),
    ).toBe(0);
  });

  it("keeps nested grid paragraph overflow visible outside the cell rect", () => {
    const events: string[] = [];
    const overflow = paragraph("nested-overflow", events);
    Object.assign(overflow, {
      paintBounds: Object.freeze({
        x: 0,
        y: -30,
        width: 60,
        height: 50,
      }),
    });
    const nested = block("nested", overflow, 0, 100);
    const owner = block("grid-owner", undefined, 0, 100, {
      grid: {
        cells: [
          {
            rect: { x: 0, y: 100, width: 100, height: 20 },
            blocks: [nested],
          },
        ],
      } as unknown as NonNullable<BlockLayout["grid"]>,
    });

    const list = compileParagraphRasterDisplayList({
      layout: documentLayout([owner]),
      dpr: 1,
      zoom: 1,
      // Neither the top-level block nor the grid cell intersects this slice.
      sourceRect: { x: 0, y: 75, width: 100, height: 10 },
    });

    expect(list.commands).toHaveLength(1);
    expect(list.commands[0]?.resource.id).toBe("nested-overflow");
    expect(list.commands[0]?.bounds).toEqual({
      x: 0,
      y: 70,
      width: 60,
      height: 50,
    });
  });

  it("repaints only normalized damage bands on a freshly cleared paragraph layer", () => {
    const events: string[] = [];
    const surface = new FakeRasterSurface(events);

    paintParagraphRasterPlacement({
      target: surface,
      layout: documentLayout([
        block("unchanged", paragraph("unchanged", events), 5, 6),
        block("changed", paragraph("changed", events), 5, 60),
        block("later", paragraph("later", events), 5, 120),
      ]),
      dpr: 2,
      zoom: 1.5,
      sourceRect: { x: 0, y: 0, width: 100, height: 150 },
      damage: [
        { x: 5, y: 58, width: 60, height: 24 },
        // Overlap is merged so paragraph alpha is never applied twice.
        { x: 5, y: 80, width: 60, height: 2 },
      ],
    });

    expect(events).toEqual([
      "clear:0:0:0:0",
      "save",
      "concat:3:0:0:3:0:0",
      "clip:0:0:100:150",
      "save",
      "clip:0:57:100:26",
      "paint:changed:5:60",
      "restore",
      "restore",
      "flush",
    ]);
  });

  it("uses a raster layer clear boundary and never owns target disposal", () => {
    const events: string[] = [];
    const surface = new FakeRasterSurface(events);
    const layer: ParagraphRasterLayer = {
      canvas: document.createElement("canvas"),
      surface,
      get disposed() {
        return surface.disposed;
      },
      resize(width, height) {
        surface.resize(width, height);
      },
      clear() {
        events.push("layer-clear");
      },
      compositeInto() {},
    };

    paintParagraphRasterPlacement({
      target: layer,
      layout: documentLayout([]),
      dpr: 1,
      zoom: 1,
    });
    expect(events).toEqual([
      "layer-clear",
      "save",
      "concat:1:0:0:1:0:0",
      "restore",
      "flush",
    ]);
    expect(surface.disposeCount).toBe(0);

    surface.dispose();
    expect(() =>
      paintParagraphRasterPlacement({
        target: layer,
        layout: documentLayout([]),
        dpr: 1,
        zoom: 1,
      }),
    ).toThrow("disposed");
    expect(surface.disposeCount).toBe(1);
  });
});

function paragraph(id: string, events: string[]): ParagraphIntrinsicLayout {
  return {
    kind: "paragraph",
    id,
    width: 60,
    height: 20,
    disposed: false,
    paint(_surface: RasterSurface, x: number, y: number) {
      events.push(`paint:${id}:${x}:${y}`);
    },
  } as unknown as ParagraphIntrinsicLayout;
}

function marker(
  paragraphLayout: ParagraphIntrinsicLayout,
  x: number,
  y: number,
): NonNullable<BlockLayout["marker"]> {
  return {
    paragraph: paragraphLayout,
    paragraphOrigin: { x, y },
    paragraphResource: resource(paragraphLayout),
  } as unknown as NonNullable<BlockLayout["marker"]>;
}

function grid(
  blocks: readonly BlockLayout[],
): NonNullable<BlockLayout["grid"]> {
  return {
    cells: [
      {
        rect: { x: 0, y: 0, width: 200, height: 200 },
        blocks,
      },
    ],
  } as unknown as NonNullable<BlockLayout["grid"]>;
}

function block(
  key: string,
  paragraphLayout: ParagraphIntrinsicLayout | undefined,
  x: number,
  y: number,
  extras: {
    readonly marker?: NonNullable<BlockLayout["marker"]>;
    readonly grid?: NonNullable<BlockLayout["grid"]>;
  } = {},
): BlockLayout {
  const rect = Object.freeze({ x, y, width: 100, height: 20 });
  return {
    key,
    rect,
    box: {
      style: {
        margin: { top: 0, right: 0, bottom: 0, left: 0 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        border: {},
        borderRadius: 0,
        boxShadows: [],
        opacity: 1,
        overflow: "visible",
      },
      marginBox: rect,
      borderBox: rect,
      paddingBox: rect,
      contentBox: rect,
    },
    ...(paragraphLayout === undefined
      ? {}
      : {
          paragraph: paragraphLayout,
          paragraphOrigin: { x, y },
          paragraphResource: resource(paragraphLayout),
        }),
    ...(extras.marker === undefined ? {} : { marker: extras.marker }),
    ...(extras.grid === undefined ? {} : { grid: extras.grid }),
  } as unknown as BlockLayout;
}

function resource(paragraph: ParagraphIntrinsicLayout) {
  return Object.freeze({
    key: paragraph.id,
    fingerprint: paragraph.id,
    artifact: paragraph as unknown as ParagraphArtifact,
  });
}

function documentLayout(blocks: readonly BlockLayout[]): DocumentLayout {
  const width = blocks.reduce(
    (maximum, value) =>
      Math.max(maximum, value.box.marginBox.x + value.box.marginBox.width),
    0,
  );
  const height = blocks.reduce(
    (maximum, value) =>
      Math.max(maximum, value.box.marginBox.y + value.box.marginBox.height),
    0,
  );
  return {
    width,
    height,
    blocks,
    blockIndex: createBlockFlowIndex(blocks),
  } as unknown as DocumentLayout;
}

class FakeRasterSurface implements RasterSurface {
  readonly backend = "software" as const;
  readonly canvas = { width: 100, height: 100 } as RasterCanvas;
  readonly #events: string[];
  width = 100;
  height = 100;
  disposed = false;
  flushCount = 0;
  disposeCount = 0;

  constructor(events: string[]) {
    this.#events = events;
  }

  clear(color: GraphicsColor): void {
    this.#assertActive();
    this.#events.push(
      `clear:${color.red}:${color.green}:${color.blue}:${color.alpha}`,
    );
  }

  save(): void {
    this.#assertActive();
    this.#events.push("save");
  }

  restore(): void {
    this.#assertActive();
    this.#events.push("restore");
  }

  concat(transform: GraphicsAffineTransform): void {
    this.#assertActive();
    this.#events.push(
      `concat:${transform.a}:${transform.b}:${transform.c}:${transform.d}:${transform.e}:${transform.f}`,
    );
  }

  clipRect(rect: GraphicsRect): void {
    this.#assertActive();
    this.#events.push(`clip:${rect.x}:${rect.y}:${rect.width}:${rect.height}`);
  }

  resize(width: number, height: number): void {
    this.#assertActive();
    this.width = width;
    this.height = height;
  }

  flush(): void {
    this.#assertActive();
    this.flushCount += 1;
    this.#events.push("flush");
  }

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

  #assertActive(): void {
    if (this.disposed) {
      throw new Error("FakeRasterSurface is disposed");
    }
  }
}
