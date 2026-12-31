import { describe, expect, it } from "vitest";

import { createCanvasFlowArtifactForTest } from "../../testing.js";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { stackBlocks } from "@soeditor/render-kernel";
import type { CanvasSceneModel } from "@soeditor/render-kernel";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { compileTargetDisplayList } from "./target-paint.js";
import { deriveTargetPaintInvalidation } from "./target-paint-invalidation.js";

describe("target paint invalidation", () => {
  it("fully repaints changed or removed target decorations even with unchanged content", () => {
    const previous = frameForText("same", { decorationX: 10 });
    for (const next of [
      frameForText("same", { decorationX: 20 }),
      frameForText("same"),
    ]) {
      const result = deriveTargetPaintInvalidation(previous, next, new Set());
      expect(result.repaintTargetIds).toEqual(new Set(["target"]));
      expect(result.damageByTargetId.size).toBe(0);
    }
    expect(
      deriveTargetPaintInvalidation(
        previous,
        frameForText("same", { decorationX: 10 }),
        new Set(),
      ).repaintTargetIds,
    ).toEqual(new Set());
  });

  it("derives bounded damage by comparing old and new frame artifacts", () => {
    const previous = frameForText("old");
    const next = frameForText("new");

    const invalidation = deriveTargetPaintInvalidation(
      previous,
      next,
      new Set(["block"]),
    );

    expect(invalidation.repaintTargetIds).toEqual(new Set(["target"]));
    expect(invalidation.damageByTargetId.get("target")?.sourceRects).toEqual([
      expect.objectContaining({ width: 120, height: 20 }),
    ]);
  });

  it("maps all placement occurrences into target space without mixing source damage", () => {
    const before = frameForText("old", { replicaPlacements: true });
    const after = frameForText("new", { replicaPlacements: true });
    const damage = deriveTargetPaintInvalidation(
      before,
      after,
      new Set(["block"]),
    ).damageByTargetId.get("target");
    expect(damage?.targetRects).toEqual([
      { x: 0, y: 0, width: 120, height: 20 },
      { x: 0, y: 60, width: 120, height: 20 },
    ]);
    expect(damage?.sourceRects).toBeUndefined();
    const target = after.presented.plan.targets[0]!;
    const list = compileTargetDisplayList(
      {
        target,
        tile: {
          id: "gap",
          targetId: target.id,
          backingWidth: 120,
          backingHeight: 20,
          targetLocalRect: { x: 0, y: 30, width: 120, height: 20 },
        },
      },
      after,
      {
        zoom: 1,
        dpr: 1,
        color: "#000000",
        background: "#ffffff",
        interactionState: { hoveredKey: null, pressedKey: null },
        gridResizePreview: null,
        selectionAddress: null,
        transientRangeOverlays: [],
        selectionPaintKeys: null,
        forceFullPaint: false,
        damageByTargetId: new Map([[target.id, damage!]]),
      },
    );
    expect(list).toBeNull();
  });

  it("requires a full repaint when frame raster geometry changes", () => {
    const previous = frameForText("old");
    const next = Object.freeze({
      ...frameForText("old"),
      geometry: Object.freeze({ zoom: 2, dpr: 1 }),
    }) as unknown as CanvasPresentationFrame;

    const invalidation = deriveTargetPaintInvalidation(
      previous,
      next,
      new Set(),
    );

    expect(invalidation.repaintTargetIds).toBeNull();
    expect(invalidation.damageByTargetId.size).toBe(0);
  });

  it("damages only the moving selection edge when unchanged line rects cancel", () => {
    const previous = frameForText("abcdefghijkl", {
      contentWidth: 40,
      selectionEnd: 8,
    });
    const next = frameForText("abcdefghijkl", {
      contentWidth: 40,
      selectionEnd: 10,
    });

    const invalidation = deriveTargetPaintInvalidation(
      previous,
      next,
      new Set(),
    );

    expect(invalidation.repaintTargetIds).toEqual(new Set(["target"]));
    expect(invalidation.damageByTargetId.get("target")?.sourceRects).toEqual([
      { x: 0, y: 40, width: 20, height: 20 },
    ]);
  });

  it("does not repaint unchanged selection geometry", () => {
    const previous = frameForText("abcdefghijkl", {
      contentWidth: 40,
      selectionEnd: 8,
    });
    const next = frameForText("abcdefghijkl", {
      contentWidth: 40,
      selectionEnd: 8,
    });

    const invalidation = deriveTargetPaintInvalidation(
      previous,
      next,
      new Set(),
    );

    expect(invalidation.repaintTargetIds).toEqual(new Set());
    expect(invalidation.damageByTargetId.size).toBe(0);
  });

  it("repaints selection-owning targets when the selection address moves", () => {
    const previous = frameForText("abcdefghijkl", {
      contentWidth: 40,
      selectionEnd: 8,
      replicaPlacements: true,
      selectionAddress: Object.freeze({
        targetId: "target",
        placementId: "placement",
      }),
    });
    const next = frameForText("abcdefghijkl", {
      contentWidth: 40,
      selectionEnd: 8,
      replicaPlacements: true,
      selectionAddress: Object.freeze({
        targetId: "target",
        placementId: "replica",
      }),
    });

    const invalidation = deriveTargetPaintInvalidation(
      previous,
      next,
      new Set(),
    );

    expect(invalidation.repaintTargetIds).toEqual(new Set(["target"]));
  });

  it("does not repaint when the selection address changes without selection coverage", () => {
    const previous = frameForText("abcdefghijkl", {
      replicaPlacements: true,
      selectionAddress: Object.freeze({
        targetId: "target",
        placementId: "placement",
      }),
    });
    const next = frameForText("abcdefghijkl", {
      replicaPlacements: true,
      selectionAddress: Object.freeze({
        targetId: "target",
        placementId: "replica",
      }),
    });

    const invalidation = deriveTargetPaintInvalidation(
      previous,
      next,
      new Set(),
    );

    expect(invalidation.repaintTargetIds).toEqual(new Set());
    expect(invalidation.damageByTargetId.size).toBe(0);
  });

  it("does not repaint when the selection address is unchanged", () => {
    const address = Object.freeze({
      targetId: "target",
      placementId: "replica",
    });
    const previous = frameForText("abcdefghijkl", {
      contentWidth: 40,
      selectionEnd: 8,
      replicaPlacements: true,
      selectionAddress: address,
    });
    const next = frameForText("abcdefghijkl", {
      contentWidth: 40,
      selectionEnd: 8,
      replicaPlacements: true,
      selectionAddress: address,
    });

    const invalidation = deriveTargetPaintInvalidation(
      previous,
      next,
      new Set(),
    );

    expect(invalidation.repaintTargetIds).toEqual(new Set());
    expect(invalidation.damageByTargetId.size).toBe(0);
  });
});

function frameForText(
  text: string,
  overrides: {
    readonly contentWidth?: number;
    readonly decorationX?: number;
    readonly selectionEnd?: number;
    readonly selectionAddress?: CanvasPresentationFrame["selectionAddress"];
    readonly replicaPlacements?: boolean;
  } = {},
): CanvasPresentationFrame {
  const contentWidth = overrides.contentWidth ?? 120;
  const options = createDeterministicLayoutOptions({
    contentWidth,
    padding: 0,
    blockGap: 0,
    lineHeight: 20,
    unitWidth: 10,
  });
  const layout = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "block",
        text,
        options,
      }),
    ],
    options,
  );
  const targetHeight = layout.height;
  const flow = createCanvasFlowArtifactForTest({ id: "flow", layout });
  const sourceRect = Object.freeze({
    x: 0,
    y: 0,
    width: contentWidth,
    height: targetHeight,
  });
  const targetRect = Object.freeze({
    x: 0,
    y: 0,
    width: contentWidth,
    height: targetHeight,
  });
  const placementIds =
    overrides.replicaPlacements === true
      ? Object.freeze(["placement", "replica"])
      : Object.freeze(["placement"]);
  const targetPlacements = placementIds.map((id) =>
    Object.freeze({
      id,
      flowId: flow.id,
      fragmentId: "fragment",
      sourceRect,
      rect: id === "replica" ? { ...targetRect, y: 60 } : targetRect,
    }),
  );
  const target = Object.freeze({
    id: "target",
    ...(overrides.decorationX === undefined
      ? {}
      : {
          appearance: {
            decorations: [
              {
                color: "#c0c0c0",
                rect: { x: overrides.decorationX, y: 0, width: 10, height: 1 },
              },
            ],
          },
        }),
    rect: overrides.replicaPlacements
      ? { ...targetRect, height: targetHeight + 60 }
      : targetRect,
    placements: Object.freeze(targetPlacements),
  });
  const scenePlacements = targetPlacements.map((placement) =>
    Object.freeze({
      address: Object.freeze({
        targetId: target.id,
        placementId: placement.id,
        fragmentId: placement.fragmentId,
        flowId: flow.id,
        sourceRect: placement.sourceRect,
      }),
      flow,
      placement,
      transform: {
        sourceRectToTargetBounds: (rect: typeof sourceRect) => ({
          ...rect,
          y: rect.y + placement.rect.y,
        }),
      },
    }),
  );
  const sceneTarget = Object.freeze({
    target,
    placements: Object.freeze(scenePlacements),
    order: 0,
  });
  const presented = Object.freeze({
    plan: Object.freeze({
      width: contentWidth,
      height: target.rect.height,
      targets: [target],
    }),
    targetsById: new Map([[target.id, sceneTarget]]),
    flowIdByBlockKey: new Map([["block", flow.id]]),
    flowsById: new Map([[flow.id, flow]]),
    placementsByFlowId: new Map([[flow.id, Object.freeze(scenePlacements)]]),
    sourceOccurrencesByBlockKey: new Map(),
  }) as unknown as CanvasSceneModel;
  return Object.freeze({
    rasterPlan: { dpr: 1 },
    geometry: Object.freeze({ zoom: 1, dpr: 1 }),
    presented,
    formal: presented,
    selectionSegments:
      overrides.selectionEnd === undefined
        ? Object.freeze([])
        : Object.freeze([
            Object.freeze({
              blockKey: "block",
              start: 0,
              end: overrides.selectionEnd,
              includesBlockBreak: false,
            }),
          ]),
    gridSelection: null,
    gridControlsFocus: null,
    draft: null,
    selectionAddress: overrides.selectionAddress ?? null,
  }) as unknown as CanvasPresentationFrame;
}
