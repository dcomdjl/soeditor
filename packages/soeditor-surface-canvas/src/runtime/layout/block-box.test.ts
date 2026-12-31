import { describe, expect, it } from "vitest";

import { hitTestLayout, stackBlocks } from "@soeditor/render-kernel";
import {
  createDeterministicBlockMarker,
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "./layout.test-support.js";

describe("Canvas block box layout", () => {
  it("uses the content box for paragraph wrapping and exposes four layers", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 100,
      padding: 5,
      lineHeight: 20,
      unitWidth: 10,
    });
    const intrinsic = createDeterministicUnpositionedBlock({
      key: "boxed",
      text: "abcdefghij",
      options,
      boxStyle: {
        margin: { top: 3, right: 2, bottom: 3, left: 2 },
        padding: { top: 5, right: 4, bottom: 5, left: 4 },
        border: {
          top: { paint: { kind: "solid", color: "#111827" }, width: 2 },
          right: { paint: { kind: "solid", color: "#111827" }, width: 1 },
          bottom: { paint: { kind: "solid", color: "#111827" }, width: 2 },
          left: { paint: { kind: "solid", color: "#111827" }, width: 1 },
        },
        background: { kind: "solid", color: "#ffffff" },
        borderRadius: 4,
      },
    });

    expect(intrinsic.paragraph?.lines).toHaveLength(2);
    expect(intrinsic.box.marginBox).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 60,
    });
    expect(intrinsic.box.borderBox).toEqual({
      x: 2,
      y: 3,
      width: 96,
      height: 54,
    });
    expect(intrinsic.box.paddingBox).toEqual({
      x: 3,
      y: 5,
      width: 94,
      height: 50,
    });
    expect(intrinsic.box.contentBox).toEqual({
      x: 7,
      y: 10,
      width: 86,
      height: 40,
    });

    const layout = stackBlocks([intrinsic], options);
    const block = layout.blocks[0]!;
    expect(block.box.marginBox).toEqual({ x: 5, y: 5, width: 100, height: 60 });
    expect(block.box.contentBox).toEqual({
      x: 12,
      y: 15,
      width: 86,
      height: 40,
    });
    expect(block.paragraphOrigin).toEqual({ x: 12, y: 15 });
    expect(block.lines.map((line) => line.x)).toEqual([12, 12]);
  });

  it("clips marker and descendant hit regions to a rectangular padding box", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 120,
      padding: 0,
      lineHeight: 20,
      unitWidth: 10,
    });
    const marker = createDeterministicBlockMarker({
      blockKey: "clipped",
      text: "•",
      width: 8,
      gap: 4,
      options,
    });
    const clipped = createDeterministicUnpositionedBlock({
      key: "clipped",
      text: "content",
      options,
      marker,
      boxStyle: {
        padding: 10,
        border: {
          top: { paint: { kind: "solid", color: "#000000" }, width: 2 },
          right: { paint: { kind: "solid", color: "#000000" }, width: 2 },
          bottom: { paint: { kind: "solid", color: "#000000" }, width: 2 },
          left: { paint: { kind: "solid", color: "#000000" }, width: 2 },
        },
        overflow: "clip",
      },
    });
    const clippedLayout = stackBlocks([clipped], options);
    const clippedBlock = clippedLayout.blocks[0]!;
    const markerPoint = {
      x: clippedBlock.marker!.rect.x + 1,
      y: clippedBlock.marker!.rect.y + clippedBlock.marker!.rect.height / 2,
    };
    expect(markerPoint.x < clippedBlock.box.contentClip!.x).toBe(true);
    expect(
      hitTestLayout(clippedLayout, markerPoint.x, markerPoint.y),
    ).toMatchObject({
      region: "text",
      block: { key: "clipped" },
    });

    const visible = createDeterministicUnpositionedBlock({
      key: "visible",
      text: "content",
      options,
      marker: createDeterministicBlockMarker({
        blockKey: "visible",
        text: "•",
        width: 8,
        gap: 4,
        options,
      }),
      boxStyle: {
        padding: 10,
        border: {
          left: { paint: { kind: "solid", color: "#000000" }, width: 2 },
        },
        overflow: "visible",
      },
    });
    const visibleLayout = stackBlocks([visible], options);
    const visibleMarker = visibleLayout.blocks[0]!.marker!;
    expect(
      hitTestLayout(
        visibleLayout,
        visibleMarker.rect.x + 1,
        visibleMarker.rect.y + visibleMarker.rect.height / 2,
      ),
    ).toMatchObject({ region: "marker" });
  });
});
