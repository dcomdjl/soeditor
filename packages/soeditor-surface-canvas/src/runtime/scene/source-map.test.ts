import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  caretOccurrenceForOffset,
  stackBlocks,
  createCanvasSceneModel,
  preferredVisualPlacementForSceneSourcePoint,
  preferredVisualPlacementForSceneCaretOccurrence,
  sourcePointForSceneTargetPoint,
  visualPlacementsForSceneCaretOccurrence,
  visualPlacementsForSceneSourcePoint,
} from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  CanvasPlacementPlan,
  CanvasSceneModel,
} from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";

const layoutOptions = createDeterministicLayoutOptions({
  contentWidth: 100,
  padding: 0,
  lineHeight: 20,
  measureText: (text: string): number => text.length * 10,
});

afterEach(() => vi.restoreAllMocks());

function createFlow(
  text = "abcdefghij",
  contentWidth = 100,
): CanvasFlowArtifact {
  const rootKey = "root";
  const unitKey = "root:unit";
  const options = { ...layoutOptions, contentWidth };
  const layout = stackBlocks(
    [
      {
        ...createDeterministicUnpositionedBlock({
          key: "block",
          text,
          options,
        }),
        sourceRanges: [
          {
            key: rootKey,
            type: "text",
            start: 0,
            end: text.length,
            sourceStart: 0,
            sourceEnd: text.length,
            mapping: "identity",
          },
        ],
      },
    ],
    options,
  );
  return createCanvasFlowArtifact({
    id: "flow",
    storyId: "story",
    source: Object.freeze({
      rootKey,
      units: Object.freeze([
        Object.freeze({
          key: unitKey,
          nodeType: "fixture",
          sourceNodeKeys: Object.freeze([rootKey]),
          objectKeys: Object.freeze(["block"]),
        }),
      ]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys: new Set([rootKey]),
      objectKeys: new Set(["block"]),
      unitKeyByObjectKey: new Map([["block", unitKey]]),
    }),
    layout,
    visualExtents: Object.freeze({
      bounds: Object.freeze({
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
      }),
    }),
  });
}

function createReplicaScene(): {
  flow: CanvasFlowArtifact;
  scene: CanvasSceneModel;
} {
  const flow = createFlow("abcdefghij".repeat(5));
  const scene = createCanvasSceneModel([flow], {
    width: 100,
    height: 200,
    targets: ["first", "second"].map((id, index) => ({
      id: `page-${id}`,
      rect: { x: 0, y: index * 100, width: 100, height: 100 },
      placements: [
        {
          id: `page-${id}-replica`,
          fragmentId: `page-${id}-fragment`,
          flowId: flow.id,
          sourceRect: { x: 0, y: 0, width: 100, height: 100 },
          rect: { x: 0, y: 0, width: 100, height: 100 },
        },
      ],
    })),
  });
  return { flow, scene };
}

function createTextContinuationScene(withSourceOwnership = false) {
  const flow = createFlow("abcdefghijklmnopqrst");
  const scene = createCanvasSceneModel([flow], {
    width: 100,
    height: 120,
    targets: [0, 1].map((index) => ({
      id: `page-${index + 1}`,
      rect: { x: 0, y: index * 100, width: 100, height: 20 },
      placements: [
        {
          id: "body",
          fragmentId: `fragment-${index + 1}`,
          flowId: flow.id,
          sourceRect: { x: 0, y: index * 20, width: 100, height: 20 },
          rect: { x: 0, y: 0, width: 100, height: 20 },
          ...(withSourceOwnership
            ? {
                sourceOwnership: [
                  {
                    ownerKey: "root",
                    sourceRanges: [
                      {
                        key: "root",
                        type: "text" as const,
                        start: index * 10,
                        end: (index + 1) * 10,
                        sourceStart: index * 10,
                        sourceEnd: (index + 1) * 10,

                        mapping: "identity" as const,
                      },
                    ],
                  },
                ],
              }
            : {}),
        },
      ],
    })),
  });
  return { flow, scene, block: getCanvasFlowLayout(flow).blocks[0]! };
}

it("uses explicit whitespace bounds while preserving actual content hits", () => {
  const flow = createFlow();
  const placement = (
    id: string,
    y: number,
    bandY: number,
    bandHeight: number,
  ) => ({
    id,
    fragmentId: id,
    flowId: flow.id,
    sourceRect: { x: 0, y: 0, width: 100, height: 20 },
    rect: { x: 0, y, width: 100, height: 20 },
    interactionRect: { x: 0, y: bandY, width: 100, height: bandHeight },
  });
  const scene = createCanvasSceneModel([flow], {
    width: 100,
    height: 200,
    targets: [
      {
        id: "target",
        rect: { x: 0, y: 0, width: 100, height: 200 },
        placements: [
          placement("header", 5, 0, 40),
          placement("body", 40, 40, 160),
        ],
      },
    ],
  });
  // y=32 is closer to body ink, but is still explicitly the header band.
  expect(
    sourcePointForSceneTargetPoint(scene, "target", { x: 10, y: 32 })?.address
      .placementId,
  ).toBe("header");
  expect(
    sourcePointForSceneTargetPoint(scene, "target", { x: 10, y: 45 })?.address
      .placementId,
  ).toBe("body");
  expect(
    sourcePointForSceneTargetPoint(scene, "target", { x: 10, y: 180 })?.address
      .placementId,
  ).toBe("body");
});

describe("Canvas scene source map", () => {
  it("maps a caret by its owning visual line while retaining native overhang", () => {
    const { flow, scene, block } = createTextContinuationScene();
    const nativeCaret = block.paragraph!.caretRect.bind(block.paragraph);
    const query = vi
      .spyOn(block.paragraph!, "caretRect")
      .mockImplementation((offset, affinity) => {
        const caret = nativeCaret(offset, affinity);
        return Object.freeze({
          ...caret,
          rect: Object.freeze({ ...caret.rect, y: caret.rect.y - 1 }),
        });
      });
    const occurrence = caretOccurrenceForOffset(block, 13)!;
    expect(query).toHaveBeenCalledTimes(1);
    expect(occurrence.line).toBe(block.lines[1]);
    expect(occurrence).toMatchObject({
      sourceOffset: 13,
      paragraphOffset: 13,
      affinity: "downstream",
      lineIndex: 1,
      rect: { y: 19, height: 20 },
    });
    expect(Object.isFrozen(occurrence)).toBe(true);
    for (const preference of [
      {},
      { targetId: "page-1", placementId: "body" },
    ]) {
      const visual = preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        preference,
      );
      expect(visual?.address.targetId).toBe("page-2");
      expect(visual?.scenePoint.y).toBe(99);
    }
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("keeps soft-wrap affinity at a shared logical source endpoint", () => {
    const { flow, scene, block } = createTextContinuationScene(true);
    for (const [affinity, targetId] of [
      ["upstream", "page-1"],
      ["downstream", "page-2"],
    ] as const) {
      const occurrence = caretOccurrenceForOffset(block, 10, affinity)!;
      const visual = preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        { targetId: affinity === "upstream" ? "page-2" : "page-1" },
        { key: "root", type: "text", offset: 10 },
      );
      expect(occurrence.affinity).toBe(affinity);
      expect(visual?.address.targetId).toBe(targetId);
    }
  });

  it("rejects a line occurrence from a different layout with identical source keys", () => {
    const previous = createTextContinuationScene();
    const current = createTextContinuationScene();
    const occurrence = caretOccurrenceForOffset(previous.block, 13)!;
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        current.scene,
        current.flow.id,
        occurrence,
      ),
    ).toBeNull();
  });

  it("fails closed when the owning structural line or paragraph authority is unavailable", () => {
    const { flow, scene, block } = createTextContinuationScene();
    expect(caretOccurrenceForOffset({ ...block, lines: [] }, 13)).toBeNull();
    const occurrence = caretOccurrenceForOffset(block, 13)!;
    block.paragraph!.dispose();
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
      ),
    ).toBeNull();
  });

  it("does not replace missing logical ownership with a geometric caret candidate", () => {
    const { flow, scene, block } = createTextContinuationScene(true);
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        caretOccurrenceForOffset(block, 13)!,
        {},
        { key: "root", type: "text", offset: 3 },
      ),
    ).toBeNull();
  });

  it("uses the preferred replica only after proving the same owning line", () => {
    const { flow, scene } = createReplicaScene();
    const occurrence = caretOccurrenceForOffset(
      getCanvasFlowLayout(flow).blocks[0]!,
      3,
    )!;
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        { targetId: "page-second" },
      )?.address.targetId,
    ).toBe("page-second");
  });

  it("retains a proven replica without descendant ownership beside explicit canonical ownership", () => {
    const flow = createFlow();
    const scene = createCanvasSceneModel([flow], {
      width: 100,
      height: 60,
      targets: ["canonical", "replica", "conflicting-replica"].map(
        (id, index) => ({
          id,
          rect: { x: 0, y: index * 20, width: 100, height: 20 },
          placements: [
            {
              id: "body",
              fragmentId: id,
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: 0, width: 100, height: 20 },
              ...(id === "replica"
                ? {}
                : {
                    sourceOwnership: [
                      {
                        ownerKey: "root",
                        sourceRanges: [
                          {
                            key: "root",
                            type: "text" as const,
                            start: 0,
                            end: id === "canonical" ? 10 : 2,

                            sourceStart: 0,
                            sourceEnd: id === "canonical" ? 10 : 2,
                            mapping: "identity" as const,
                          },
                        ],
                      },
                    ],
                  }),
            },
          ],
        }),
      ),
    });
    const occurrence = caretOccurrenceForOffset(
      getCanvasFlowLayout(flow).blocks[0]!,
      3,
    )!;
    const logicalPoint = { key: "root", type: "text" as const, offset: 3 };
    expect(
      visualPlacementsForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        logicalPoint,
      ).map((visual) => visual.address.targetId),
    ).toEqual(["canonical", "replica"]);
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        { targetId: "replica" },
        logicalPoint,
      )?.address.targetId,
    ).toBe("replica");
    // The point query uses the same compiled occurrence proof as the caret query.
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        occurrence.rect,
        { targetId: "replica" },
        logicalPoint,
      )?.address.targetId,
    ).toBe("replica");
  });

  it("returns every repeated source instance and honors a target preference", () => {
    const flow = createFlow();
    const scene = createCanvasSceneModel([flow], {
      width: 100,
      height: 40,
      targets: ["a", "b"].map((id, index) => ({
        id: `target-${id}`,
        rect: { x: 0, y: index * 20, width: 100, height: 20 },
        placements: [
          {
            id: `placement-${id}`,
            fragmentId: "shared-fragment",
            flowId: flow.id,
            sourceRect: { x: 0, y: 0, width: 100, height: 20 },
            rect: { x: 0, y: 0, width: 100, height: 20 },
          },
        ],
      })),
    });

    const instances = visualPlacementsForSceneSourcePoint(scene, flow.id, {
      x: 25,
      y: 10,
    });
    expect(instances.map((instance) => instance.address.targetId)).toEqual([
      "target-a",
      "target-b",
    ]);
    expect(instances[1]?.scenePoint).toEqual({ x: 25, y: 30 });
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        { x: 25, y: 10 },
        { targetId: "target-b", fragmentId: "shared-fragment" },
      )?.address,
    ).toMatchObject({
      targetId: "target-b",
      placementId: "placement-b",
      fragmentId: "shared-fragment",
      flowId: "flow",
    });
  });

  it("maps scaled placements in both directions", () => {
    const flow = createFlow();
    const scene = createCanvasSceneModel([flow], {
      width: 220,
      height: 60,
      targets: [
        {
          id: "scaled-target",
          rect: { x: 10, y: 20, width: 200, height: 40 },
          placements: [
            {
              id: "scaled-placement",
              fragmentId: "scaled-fragment",
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: 0, width: 200, height: 40 },
            },
          ],
        },
      ],
    });

    const visual = preferredVisualPlacementForSceneSourcePoint(scene, flow.id, {
      x: 25,
      y: 10,
    });
    expect(visual?.targetPoint).toEqual({ x: 50, y: 20 });
    expect(visual?.scenePoint).toEqual({ x: 60, y: 40 });

    const source = sourcePointForSceneTargetPoint(scene, "scaled-target", {
      x: 100,
      y: 20,
    });
    expect(source?.sourcePoint).toEqual({ x: 50, y: 10 });
    expect(source?.address).toMatchObject({
      targetId: "scaled-target",
      placementId: "scaled-placement",
      fragmentId: "scaled-fragment",
      flowId: "flow",
    });
  });

  it("uses the later overlapping placement as the topmost source mapping", () => {
    const flow = createFlow("abcdefghijk");
    const scene = createCanvasSceneModel([flow], {
      width: 100,
      height: 20,
      targets: [
        {
          id: "overlap",
          rect: { x: 0, y: 0, width: 100, height: 20 },
          placements: [0, 20].map((sourceTop, index) => ({
            id: `line-${index}`,
            fragmentId: `fragment-${index}`,
            flowId: flow.id,
            sourceRect: {
              x: 0,
              y: sourceTop,
              width: 100,
              height: 20,
            },
            rect: { x: 0, y: 0, width: 100, height: 20 },
          })),
        },
      ],
    });

    expect(
      sourcePointForSceneTargetPoint(scene, "overlap", { x: 5, y: 5 })
        ?.sourcePoint,
    ).toEqual({ x: 5, y: 25 });
  });

  it("honors optional clips for visibility and nearest-point mapping", () => {
    const flow = createFlow();
    const plan: CanvasPlacementPlan = {
      width: 100,
      height: 40,
      targets: [
        {
          id: "clipped",
          rect: { x: 0, y: 0, width: 100, height: 20 },
          placements: [
            {
              id: "clipped-instance",
              fragmentId: "shared-fragment",
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: 0, width: 100, height: 20 },
              clip: { x: 25, y: 0, width: 50, height: 20 },
            },
          ],
        },
        {
          id: "complete",
          rect: { x: 0, y: 20, width: 100, height: 20 },
          placements: [
            {
              id: "complete-instance",
              fragmentId: "shared-fragment",
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: 0, width: 100, height: 20 },
            },
          ],
        },
      ],
    };
    const scene = createCanvasSceneModel([flow], plan);

    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, { x: 10, y: 10 }).map(
        (instance) => instance.address.targetId,
      ),
    ).toEqual(["complete"]);
    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, { x: 50, y: 10 }).map(
        (instance) => instance.address.targetId,
      ),
    ).toEqual(["clipped", "complete"]);
    const nearest = sourcePointForSceneTargetPoint(scene, "clipped", {
      x: 0,
      y: 10,
    });
    expect(nearest?.targetPoint).toEqual({ x: 25, y: 10 });
    expect(nearest?.sourcePoint).toEqual({ x: 25, y: 10 });
  });

  it("maps only the visible part of canonical clipped overflow", () => {
    const flow = createFlow();
    const scene = createCanvasSceneModel([flow], {
      width: 100,
      height: 20,
      targets: [
        {
          id: "overflow",
          rect: { x: 0, y: 0, width: 100, height: 20 },
          placements: [
            {
              id: "overflow-instance",
              fragmentId: "overflow-fragment",
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: -10, width: 100, height: 40 },
              clip: { x: 0, y: 10, width: 100, height: 20 },
              overflow: "clip",
            },
          ],
        },
      ],
    });

    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, {
        x: 50,
        y: 2,
      }),
    ).toEqual([]);
    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, {
        x: 50,
        y: 10,
      })[0]?.targetPoint,
    ).toEqual({ x: 50, y: 10 });
    const nearest = sourcePointForSceneTargetPoint(scene, "overflow", {
      x: 50,
      y: 40,
    });
    expect(nearest?.targetPoint).toEqual({ x: 50, y: 20 });
    expect(nearest?.sourcePoint).toEqual({ x: 50, y: 15 });
  });

  it("does not expose a zero-area overflow clip to hit or source mapping", () => {
    const flow = createFlow();
    const scene = createCanvasSceneModel([flow], {
      width: 100,
      height: 20,
      targets: [
        {
          id: "hidden-overflow",
          rect: { x: 0, y: 0, width: 100, height: 20 },
          placements: [
            {
              id: "hidden-overflow-instance",
              fragmentId: "hidden-overflow-fragment",
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: 0, width: 100, height: 20 },
              clip: { x: 0, y: 0, width: 100, height: 0 },
              overflow: "clip",
            },
          ],
        },
      ],
    });

    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, {
        x: 50,
        y: 10,
      }),
    ).toEqual([]);
    expect(
      sourcePointForSceneTargetPoint(scene, "hidden-overflow", {
        x: 50,
        y: 10,
      }),
    ).toBeNull();
  });

  it("owns a source point exactly on a fragment seam to the following placement", () => {
    const flow = createFlow("abcdefghij".repeat(10));
    const scene = createCanvasSceneModel([flow], {
      width: 100,
      height: 200,
      targets: [
        {
          id: "paged",
          rect: { x: 0, y: 0, width: 100, height: 200 },
          placements: [
            {
              id: "upper",
              fragmentId: "upper-fragment",
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 100 },
              rect: { x: 0, y: 0, width: 100, height: 100 },
            },
            {
              id: "lower",
              fragmentId: "lower-fragment",
              flowId: flow.id,
              sourceRect: { x: 0, y: 100, width: 100, height: 100 },
              rect: { x: 0, y: 100, width: 100, height: 100 },
            },
          ],
        },
      ],
    });

    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, {
        x: 10,
        y: 100,
      }).map((instance) => instance.address.placementId),
    ).toEqual(["lower"]);
    // The following placement keeps an epsilon start-edge tolerance, so the
    // exclusively previous-placement window ends just before 100 - 0.001;
    // 99.999 equals 100 - 0.001 exactly in IEEE 754 doubles and stays shared.
    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, {
        x: 10,
        y: 99.998,
      }).map((instance) => instance.address.placementId),
    ).toEqual(["upper"]);
    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, {
        x: 10,
        y: 99.999,
      }).map((instance) => instance.address.placementId),
    ).toEqual(["upper", "lower"]);
  });

  it("returns both replicas over shared source coverage and prefers the exact address match", () => {
    const { flow, scene } = createReplicaScene();
    const instances = visualPlacementsForSceneSourcePoint(scene, flow.id, {
      x: 10,
      y: 10,
    });
    expect(instances.map((instance) => instance.address.targetId)).toEqual([
      "page-first",
      "page-second",
    ]);
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        { x: 10, y: 10 },
        { targetId: "page-second", placementId: "page-second-replica" },
      )?.address,
    ).toMatchObject({
      targetId: "page-second",
      placementId: "page-second-replica",
    });
  });

  it("keeps the visual target when only the exact address preference is stale", () => {
    const { flow, scene } = createReplicaScene();
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        { x: 10, y: 10 },
        { targetId: "page-second", placementId: "stale-placement" },
      )?.address,
    ).toMatchObject({
      targetId: "page-second",
      placementId: "page-second-replica",
    });
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        { x: 10, y: 10 },
        { targetId: "missing-target", placementId: "stale-placement" },
      )?.address,
    ).toMatchObject({
      targetId: "page-first",
      placementId: "page-first-replica",
    });
  });

  it("lets logical descendant ownership override a stale visual preference", () => {
    const flow = createFlow();
    const scene = createCanvasSceneModel([flow], {
      width: 100,
      height: 40,
      targets: ["first", "second"].map((id, index) => ({
        id: `page-${id}`,
        rect: { x: 0, y: index * 20, width: 100, height: 20 },
        placements: [
          {
            id: `body-${id}`,
            fragmentId: `fragment-${id}`,
            flowId: flow.id,
            sourceRect: { x: 0, y: 0, width: 100, height: 20 },
            rect: { x: 0, y: 0, width: 100, height: 20 },
            sourceOwnership: [
              {
                ownerKey: "root",
                sourceRanges: [
                  {
                    key: "root",
                    type: "text" as const,
                    start: 0,
                    end: 5,
                    sourceStart: index === 0 ? 0 : 5,
                    sourceEnd: index === 0 ? 5 : 10,

                    mapping: "identity" as const,
                  },
                ],
              },
            ],
          },
        ],
      })),
    });

    const sourcePoint = { x: 10, y: 10 };
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        sourcePoint,
        { targetId: "page-first", placementId: "body-first" },
        { key: "root", type: "text", offset: 7 },
      )?.address,
    ).toMatchObject({ targetId: "page-second", placementId: "body-second" });
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        sourcePoint,
        { targetId: "page-first", placementId: "body-first" },
        { key: "root", type: "text", offset: 5 },
      )?.address.targetId,
    ).toBe("page-second");
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        sourcePoint,
        {},
        { key: "root", type: "text", offset: 10 },
      )?.address.targetId,
    ).toBe("page-second");
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        sourcePoint,
        { targetId: "page-first", placementId: "body-first" },
        { key: "root", type: "text", offset: 11 },
      ),
    ).toBeNull();
  });

  it("lets logical ownership choose a continuation even when native caret geometry remains above the structural seam", () => {
    const flow = createFlow("abcdefghij", 50);
    const scene = createCanvasSceneModel([flow], {
      width: 100,
      height: 40,
      targets: ["first", "second"].map((id, index) => ({
        id: `page-${id}`,
        rect: { x: 0, y: index * 20, width: 100, height: 20 },
        placements: [
          {
            id: `body-${id}`,
            fragmentId: `fragment-${id}`,
            flowId: flow.id,
            sourceRect: { x: 0, y: index * 20, width: 50, height: 20 },
            rect: { x: 0, y: 0, width: 100, height: 20 },
            sourceOwnership: [
              {
                ownerKey: "root",
                sourceRanges: [
                  {
                    key: "root",
                    type: "text" as const,
                    start: 0,
                    end: 5,
                    sourceStart: index === 0 ? 0 : 5,
                    sourceEnd: index === 0 ? 5 : 10,

                    mapping: "identity" as const,
                  },
                ],
              },
            ],
          },
        ],
      })),
    });

    // The native caret top is still geometrically inside page 1, while the
    // TextNode offset is already owned by the page-2 continuation.
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        { x: 10, y: 19 },
        { targetId: "page-first", placementId: "body-first" },
        { key: "root", type: "text", offset: 7 },
      )?.address,
    ).toMatchObject({ targetId: "page-second", placementId: "body-second" });
  });

  it("resolves an empty preference to stable placement-plan order", () => {
    const { flow, scene } = createReplicaScene();
    expect(
      preferredVisualPlacementForSceneSourcePoint(scene, flow.id, {
        x: 10,
        y: 10,
      })?.address.targetId,
    ).toBe("page-first");
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        { x: 10, y: 10 },
        {},
      )?.address.targetId,
    ).toBe("page-first");
  });
});
