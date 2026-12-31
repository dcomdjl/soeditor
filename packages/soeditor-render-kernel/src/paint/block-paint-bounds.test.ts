import { describe, expect, it } from "vitest";

import type { BlockLayout, DocumentLayout } from "../layout/types.js";
import {
  canvasBlockDamageForBlockChange,
  canvasBlockPaintBoundsForBlock,
  canvasBlocksIntersectingPaintRect,
} from "./block-paint-bounds.js";

describe("Canvas block paint bounds", () => {
  it("tracks old and new atom chrome overflow without changing layout", () => {
    const previous = blockWithAtomShadow(8);
    const next = blockWithAtomShadow(0);

    expect(canvasBlockPaintBoundsForBlock(previous)).toEqual({
      x: -24,
      y: -32,
      width: 148,
      height: 84,
    });
    expect(canvasBlockDamageForBlockChange(previous, next)).toEqual({
      x: -24,
      y: -32,
      width: 148,
      height: 84,
    });
    expect(previous.box.marginBox).toEqual(next.box.marginBox);
  });

  it("reserves transient hover overflow for paint-only pointer changes", () => {
    const block = blockWithAtomShadow(0, 3);

    expect(canvasBlockPaintBoundsForBlock(block)).toEqual({
      x: -4,
      y: -12,
      width: 108,
      height: 44,
    });
  });

  it("tracks marker vector stroke and transient chrome overflow", () => {
    const previous = blockWithMarkerVisual(true);
    const next = blockWithMarkerVisual(false);

    expect(canvasBlockPaintBoundsForBlock(previous)).toEqual({
      x: -29,
      y: -7,
      width: 129,
      height: 34,
    });
    expect(canvasBlockDamageForBlockChange(previous, next)).toEqual({
      x: -29,
      y: -7,
      width: 129,
      height: 34,
    });
  });

  it("tracks block outer-shadow removal without changing structural geometry", () => {
    const previous = blockWithOuterShadow(8);
    const next = blockWithOuterShadow(2);
    const previousBounds = canvasBlockPaintBoundsForBlock(previous);

    expect(previousBounds.x).toBeLessThan(previous.box.borderBox.x);
    expect(previousBounds.y).toBeLessThan(previous.box.borderBox.y);
    expect(previousBounds.x + previousBounds.width).toBeGreaterThan(
      previous.box.borderBox.x + previous.box.borderBox.width,
    );
    expect(previousBounds.y + previousBounds.height).toBeGreaterThan(
      previous.box.borderBox.y + previous.box.borderBox.height,
    );
    expect(canvasBlockDamageForBlockChange(previous, next)).toEqual(
      previousBounds,
    );
    expect(previous.box.marginBox).toEqual(next.box.marginBox);
    expect(previous.box.borderBox).toEqual(next.box.borderBox);
  });

  it("finds paint overflow in an adjacent source slice", () => {
    const block = blockWithOuterShadow(8);
    const layout = {
      width: 100,
      height: 20,
      blocks: [block],
      blockIndex: {
        entries: [{ key: block.key, index: 0, top: 0, bottom: 20 }],
        indexByKey: new Map([[block.key, 0]]),
      },
    } as unknown as DocumentLayout;

    expect(
      canvasBlocksIntersectingPaintRect(layout, {
        x: 0,
        y: 20,
        width: 100,
        height: 20,
      }),
    ).toEqual([block]);
  });
});

function blockWithAtomShadow(
  blurRadius: number,
  hoverBlurRadius?: number,
): BlockLayout {
  const shadow = (blur: number) => ({
    color: "#000000",
    offsetX: 0,
    offsetY: 0,
    blurRadius: blur,
  });
  return {
    key: "block",
    rect: { x: 0, y: 0, width: 100, height: 20 },
    box: blockBox(),
    atomRuns: [
      {
        key: "atom",
        rect: { x: 10, y: 2, width: 80, height: 16 },
        visualOrigin: { x: 10, y: 2 },
        visualLayout: { width: 80, height: 16, parts: [] },
        paintStyle:
          blurRadius <= 0 ? undefined : { boxShadows: [shadow(blurRadius)] },
        transientStyle:
          hoverBlurRadius === undefined
            ? undefined
            : { hover: { boxShadows: [shadow(hoverBlurRadius)] } },
      },
    ],
  } as unknown as BlockLayout;
}

function blockWithMarkerVisual(withHoverShadow: boolean): BlockLayout {
  return {
    key: "marker-block",
    rect: { x: 0, y: 0, width: 100, height: 20 },
    box: blockBox(),
    lines: [{ x: 0, y: 0, width: 40, height: 20 }],
    marker: {
      text: "marker",
      rect: { x: -20, y: 0, width: 16, height: 20 },
      visual: {
        kind: "vector",
        fallbackText: "marker",
        width: 12,
        height: 12,
        primitives: [
          {
            kind: "path",
            commands: [
              { kind: "move-to", x: 0, y: 0 },
              { kind: "line-to", x: 1, y: 1 },
            ],
            stroke: {
              paint: { kind: "solid", color: "#2563eb" },
              width: 4,
            },
          },
        ],
        transientStyle: withHoverShadow
          ? {
              hover: {
                boxShadows: [
                  {
                    color: "#000000",
                    offsetX: 0,
                    offsetY: 0,
                    blurRadius: 2,
                    spreadRadius: 1,
                  },
                ],
              },
            }
          : undefined,
      },
    },
  } as unknown as BlockLayout;
}

function blockWithOuterShadow(blurRadius: number): BlockLayout {
  return {
    key: "outer-shadow",
    type: "paragraph",
    text: "",
    lines: [],
    textNodeKeys: [],
    textNodeRanges: [],
    rect: { x: 0, y: 0, width: 100, height: 20 },
    box: blockBox([
      {
        color: "#000000",
        offsetX: 0,
        offsetY: 0,
        blurRadius,
      },
    ]),
  } as unknown as BlockLayout;
}

function blockBox(
  boxShadows: BlockLayout["box"]["style"]["boxShadows"] = [],
): BlockLayout["box"] {
  const rect = Object.freeze({ x: 0, y: 0, width: 100, height: 20 });
  return Object.freeze({
    style: Object.freeze({
      margin: Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 }),
      padding: Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 }),
      border: Object.freeze({}),
      borderRadius: 0,
      boxShadows: Object.freeze([...boxShadows]),
      opacity: 1,
      overflow: "visible" as const,
    }),
    marginBox: rect,
    borderBox: rect,
    paddingBox: rect,
    contentBox: rect,
  });
}
