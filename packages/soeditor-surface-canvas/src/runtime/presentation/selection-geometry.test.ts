import { describe, expect, it, vi } from "vitest";
import { stackBlocks } from "@soeditor/render-kernel";
import {
  createCanvasFlowArtifactForTest,
  createCanvasSceneModelForTest,
} from "../../testing.js";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { resolveCanvasSelectionViewportRects } from "./selection-geometry.js";

function fixture() {
  const options = createDeterministicLayoutOptions({
    contentWidth: 40,
    padding: 0,
    blockGap: 0,
    lineHeight: 20,
    unitWidth: 10,
  });
  const layout = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "text",
        text: "abcdefghij",
        options,
      }),
    ],
    options,
  );
  const flow = createCanvasFlowArtifactForTest({ id: "flow", layout });
  const scene = createCanvasSceneModelForTest([flow], {
    width: 200,
    height: 200,
    targets: [
      {
        id: "page",
        rect: { x: 20, y: 30, width: 140, height: 100 },
        placements: [
          {
            id: "original",
            fragmentId: "fragment",
            flowId: "flow",
            sourceRect: { x: 0, y: 0, width: 40, height: 60 },
            rect: { x: 10, y: 10, width: 40, height: 60 },
          },
          {
            id: "replica",
            fragmentId: "fragment",
            flowId: "flow",
            sourceRect: { x: 0, y: 0, width: 40, height: 60 },
            rect: { x: 70, y: 10, width: 40, height: 60 },
          },
        ],
      },
    ],
  });
  const frame = {
    presented: scene,
    geometry: { zoom: 2 },
    selectionAddress: { targetId: "page", placementId: "replica" },
    selectionSegments: [
      { blockKey: "text", start: 1, end: 9, includesBlockBreak: false },
    ],
  } as unknown as CanvasPresentationFrame;
  const host = document.createElement("div");
  vi.spyOn(host, "getBoundingClientRect").mockReturnValue(
    new DOMRect(100, 200, 300, 300),
  );
  host.scrollLeft = 5;
  host.scrollTop = 7;
  return { frame, host, dispose: () => options.graphicsProvider.dispose() };
}

describe("accepted text selection viewport geometry", () => {
  it("uses native line rectangles, the selected replica, zoom and host scroll exactly once", () => {
    const f = fixture();
    try {
      const rects = resolveCanvasSelectionViewportRects(f.frame, f.host, {
        x: 0,
        y: 0,
        width: 200,
        height: 200,
      });
      expect(rects).toEqual([
        {
          x: 295,
          y: 273,
          width: 60,
          height: 40,
          targetId: "page",
          placementId: "replica",
        },
        {
          x: 275,
          y: 313,
          width: 80,
          height: 40,
          targetId: "page",
          placementId: "replica",
        },
        {
          x: 275,
          y: 353,
          width: 20,
          height: 40,
          targetId: "page",
          placementId: "replica",
        },
      ]);
      expect(Object.isFrozen(rects)).toBe(true);
    } finally {
      f.dispose();
    }
  });
  it("clips offscreen fragments instead of publishing old or invisible geometry", () => {
    const f = fixture();
    try {
      const rects = resolveCanvasSelectionViewportRects(f.frame, f.host, {
        x: 90,
        y: 60,
        width: 15,
        height: 10,
      });
      expect(rects).toEqual([
        {
          x: 275,
          y: 313,
          width: 30,
          height: 20,
          targetId: "page",
          placementId: "replica",
        },
      ]);
      expect(
        resolveCanvasSelectionViewportRects(f.frame, f.host, {
          x: 0,
          y: 0,
          width: 10,
          height: 10,
        }),
      ).toEqual([]);
    } finally {
      f.dispose();
    }
  });
});
