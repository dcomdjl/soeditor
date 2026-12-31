import { describe, expect, it } from "vitest";

import {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  getCanvasFlowVisualExtents,
  createBlockFlowIndex,
  resizeBlockBoxGeometry,
  stackBlocks,
  canvasScenePlacementAddressKey,
  sourcePointForSceneTargetPoint,
  visualPlacementsForSceneSourcePoint,
} from "@soeditor/render-kernel";
import { createCanvasSceneModelForTest as createCanvasSceneModel } from "../../testing.js";
import type {
  CanvasFlowArtifact,
  CanvasPlacementPlan,
  BlockLayout,
  FlowLayoutArtifact,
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

function structuralVisualExtents(layout: FlowLayoutArtifact) {
  return Object.freeze({
    bounds: Object.freeze({
      x: 0,
      y: 0,
      width: layout.width,
      height: layout.height,
    }),
  });
}

function createTextFlow(text = "abcdefghij"): CanvasFlowArtifact {
  const layout = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: "main-block",
        text,
        options: layoutOptions,
      }),
    ],
    layoutOptions,
  );
  return createCanvasFlowArtifact({
    id: "main-flow",
    storyId: "main-story",
    ...createFlowMetadata("main-root", ["main-block"]),
    layout,
    visualExtents: structuralVisualExtents(layout),
  });
}

function createStoryTextFlow(id: string, blockKey: string): CanvasFlowArtifact {
  const options = createDeterministicLayoutOptions({
    contentWidth: 100,
    padding: 0,
    lineHeight: 20,
    blockGap: 9,
    measureText: (text: string): number => text.length * 10,
  });
  const layout = stackBlocks(
    [
      createDeterministicUnpositionedBlock({
        key: blockKey,
        text: "flow",
        options,
      }),
    ],
    options,
  );
  return createCanvasFlowArtifact({
    id,
    storyId: "shared-story",
    ...createFlowMetadata(`${id}-root`, [blockKey]),
    layout,
    visualExtents: structuralVisualExtents(layout),
  });
}

function createSinglePlacementPlan(
  overrides: Partial<
    CanvasPlacementPlan["targets"][number]["placements"][number]
  > = {},
): CanvasPlacementPlan {
  return {
    width: 100,
    height: 40,
    targets: [
      {
        id: "target-a",
        rect: { x: 0, y: 0, width: 100, height: 40 },
        placements: [
          {
            id: "placement-a",
            fragmentId: "fragment-a",
            flowId: "main-flow",
            sourceRect: { x: 0, y: 0, width: 100, height: 20 },
            rect: { x: 0, y: 0, width: 100, height: 20 },
            ...overrides,
          },
        ],
      },
    ],
  };
}

function createStructuralFlow(): CanvasFlowArtifact {
  const base = createTextFlow("grid");
  const baseLayout = getCanvasFlowLayout(base);
  const original = baseLayout.blocks[0]!;
  const structural = Object.freeze({
    ...original,
    lines: Object.freeze([]),
    box: resizeBlockBoxGeometry(
      original.box,
      original.box.contentBox.width,
      40,
    ),
    grid: Object.freeze({
      width: 100,
      height: 40,
      columnOffsets: Object.freeze([0, 100]),
      rowOffsets: Object.freeze([0, 20, 40]),
      cells: Object.freeze([]),
    }),
  }) satisfies BlockLayout;
  const blocks = Object.freeze([structural]);
  const layout = Object.freeze({
    ...baseLayout,
    height: 40,
    blocks,
    blockIndex: createBlockFlowIndex(blocks),
  }) satisfies FlowLayoutArtifact;
  return createCanvasFlowArtifact({
    id: base.id,
    storyId: base.storyId,
    source: base.source,
    dependencies: base.dependencies,
    layout,
    visualExtents: structuralVisualExtents(layout),
  });
}

function createFlowMetadata(
  rootKey: string,
  objectKeys: readonly string[],
): Pick<CanvasFlowArtifact, "source" | "dependencies"> {
  const unitKey = `${rootKey}:unit`;
  return {
    source: Object.freeze({
      rootKey,
      units: Object.freeze([
        Object.freeze({
          key: unitKey,
          nodeType: "fixture",
          sourceNodeKeys: Object.freeze([rootKey]),
          objectKeys: Object.freeze([...objectKeys]),
        }),
      ]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys: new Set([rootKey]),
      objectKeys: new Set(objectKeys),
      unitKeyByObjectKey: new Map(
        objectKeys.map((objectKey) => [objectKey, unitKey]),
      ),
    }),
  };
}

describe("Canvas scene model", () => {
  it("adds story block gaps only between adjacent flows", () => {
    const first = createStoryTextFlow("first-flow", "first-block");
    const second = createStoryTextFlow("second-flow", "second-block");
    const model = createCanvasSceneModel([first, second], {
      width: 100,
      height: 40,
      targets: [
        {
          id: "story-target",
          rect: { x: 0, y: 0, width: 100, height: 40 },
          placements: [
            {
              id: "first-placement",
              fragmentId: "first-fragment",
              flowId: first.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: 0, width: 100, height: 20 },
            },
            {
              id: "second-placement",
              fragmentId: "second-fragment",
              flowId: second.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: 20, width: 100, height: 20 },
            },
          ],
        },
      ],
    });

    const story = model.storiesById.get("shared-story")!;
    const [firstBlock, secondBlock] = story.layout.blocks;

    expect(
      secondBlock!.box.marginBox.y -
        (firstBlock!.box.marginBox.y + firstBlock!.box.marginBox.height),
    ).toBe(9);
    expect(
      secondBlock!.box.marginBox.y + secondBlock!.box.marginBox.height,
    ).toBe(story.layout.height);
  });

  it("keeps target and placement offsets outside the flow-local artifact", () => {
    const flow = createTextFlow();
    const layout = getCanvasFlowLayout(flow);
    const blockY = layout.blocks[0]!.box.marginBox.y;
    const model = createCanvasSceneModel([flow], {
      width: 300,
      height: 600,
      targets: [
        {
          id: "offset-page",
          rect: { x: 40, y: 320, width: 180, height: 120 },
          placements: [
            {
              id: "offset-body",
              fragmentId: "offset-body",
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 30, y: 50, width: 100, height: 20 },
            },
          ],
        },
      ],
    });

    expect(getCanvasFlowLayout(model.flows[0]!)).toBe(layout);
    expect(getCanvasFlowVisualExtents(model.flows[0]!)).toEqual(
      getCanvasFlowVisualExtents(flow),
    );
    expect(getCanvasFlowLayout(flow).blocks[0]!.box.marginBox.y).toBe(blockY);
    expect(
      model.targets[0]!.placements[0]!.transform.sourcePointToTarget({
        x: 0,
        y: 0,
      }),
    ).toEqual({ x: 30, y: 50 });
    expect(model.targets[0]!.target.rect.y).toBe(320);
  });

  it("owns placement lists and exposes target/flow indexes", () => {
    const sourceRect = { x: 0, y: 0, width: 100, height: 20 };
    const clip = { x: 0, y: 0, width: 100, height: 20 };
    const replacement = {
      atomKey: "unused",
      text: "1",
    };
    const plan = createSinglePlacementPlan({
      sourceRect,
      clip,
      selectionActivation: "double-click",
    });
    delete (
      plan.targets[0]!.placements[0] as {
        textReplacements?: unknown;
      }
    ).textReplacements;
    const model = createCanvasSceneModel([createTextFlow()], plan);

    (
      plan.targets[0]!.placements as Array<
        CanvasPlacementPlan["targets"][number]["placements"][number]
      >
    ).push({
      id: "late",
      fragmentId: "late",
      flowId: "main-flow",
      sourceRect: { x: 0, y: 0, width: 100, height: 20 },
      rect: { x: 0, y: 0, width: 100, height: 20 },
      textReplacements: [replacement],
    });

    const owned = model.plan.targets[0]!.placements[0]!;
    expect(owned.selectionActivation).toBe("double-click");
    expect(model.plan.targets[0]!.placements).toHaveLength(1);
    expect(Object.isFrozen(owned)).toBe(true);
    expect(model.flowsById.get("main-flow")?.storyId).toBe("main-story");
    expect(model.targetsById.get("target-a")?.target.id).toBe("target-a");
  });

  it("accepts only one cross-backend color token for target backgrounds", () => {
    const flow = createTextFlow();
    const plan = createSinglePlacementPlan();
    const target = plan.targets[0]! as {
      appearance?: {
        background?: string;
        boxShadows?: readonly {
          color: string;
          offsetX: number;
          offsetY: number;
          blurRadius: number;
        }[];
      };
    };
    target.appearance = {
      background: "  RED  ",
      boxShadows: [{ color: "  BLUE ", offsetX: 0, offsetY: 1, blurRadius: 4 }],
    };

    const model = createCanvasSceneModel([flow], plan);
    expect(model.plan.targets[0]!.appearance).toEqual({
      background: "RED",
      boxShadows: [{ color: "BLUE", offsetX: 0, offsetY: 1, blurRadius: 4 }],
    });

    for (const background of [
      "linear-gradient(#fff, #000)",
      "url(https://example.test/private.png)",
    ]) {
      target.appearance = { background };
      expect(() => createCanvasSceneModel([flow], plan)).toThrow(
        /Canvas color token/i,
      );
    }
  });

  it("indexes explicit addresses and permits repeated source instances", () => {
    const flow = createTextFlow();
    const model = createCanvasSceneModel([flow], {
      width: 100,
      height: 40,
      targets: ["a", "b"].map((id, index) => ({
        id: `target-${id}`,
        rect: { x: 0, y: index * 20, width: 100, height: 20 },
        placements: [
          {
            id: "instance",
            fragmentId: "shared-fragment",
            flowId: flow.id,
            sourceRect: { x: 0, y: 0, width: 100, height: 20 },
            rect: { x: 0, y: 0, width: 100, height: 20 },
          },
        ],
      })),
    });

    expect(model.placementsByFlowId.get(flow.id)).toHaveLength(2);
    const second = model.targets[1]!.placements[0]!;
    expect(second.address).toEqual({
      targetId: "target-b",
      placementId: "instance",
      fragmentId: "shared-fragment",
      flowId: "main-flow",
      sourceRect: { x: 0, y: 0, width: 100, height: 20 },
    });
    expect(
      model.placementsByAddressKey.get(
        canvasScenePlacementAddressKey(second.address),
      ),
    ).toBe(second);
  });

  it("rejects malformed placement identity and geometry", () => {
    const flow = createTextFlow();
    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({ flowId: "missing" }),
      ),
    ).toThrow(/unknown flow/i);
    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({
          sourceRect: { x: 1, y: 0, width: 100, height: 20 },
        }),
      ),
    ).toThrow(/source escapes flow/i);
    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({
          clip: { x: 75, y: 0, width: 50, height: 20 },
        }),
      ),
    ).toThrow(/clip escapes/i);
    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({
          overflow: "clip",
        }),
      ),
    ).toThrow(/requires a clip/i);
    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({
          overflow: "visible" as "clip",
        }),
      ),
    ).toThrow(/unsupported overflow policy/i);
    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({
          selectionActivation: "hover" as "double-click",
        }),
      ),
    ).toThrow(/unsupported selection activation policy/i);
    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({
          rect: { x: 0, y: 0, width: 100, height: 60 },
          clip: { x: 0, y: 0, width: 100, height: 20 },
        }),
      ),
    ).toThrow(/target escapes/i);
    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({
          rect: { x: 0, y: -10, width: 100, height: 60 },
          clip: { x: 0, y: 0, width: 100, height: 20 },
          overflow: "clip",
        }),
      ),
    ).toThrow(/visible rect escapes/i);

    const duplicated = createSinglePlacementPlan();
    (
      duplicated.targets[0]!.placements as Array<
        CanvasPlacementPlan["targets"][number]["placements"][number]
      >
    ).push({ ...duplicated.targets[0]!.placements[0]! });
    expect(() => createCanvasSceneModel([flow], duplicated)).toThrow(
      /placement id is missing or duplicated/i,
    );
  });

  it("encodes delimiter-bearing placement address fields without collisions", () => {
    expect(
      canvasScenePlacementAddressKey({
        targetId: "target:placement",
        placementId: "fragment",
        fragmentId: "flow",
        flowId: "tail",
      }),
    ).not.toBe(
      canvasScenePlacementAddressKey({
        targetId: "target",
        placementId: "placement:fragment",
        fragmentId: "flow",
        flowId: "tail",
      }),
    );
  });

  it("accepts a canonical clipped overflow without weakening ordinary clip coverage", () => {
    const flow = createTextFlow();
    const overflow = createCanvasSceneModel(
      [flow],
      createSinglePlacementPlan({
        rect: { x: 0, y: -10, width: 100, height: 40 },
        clip: { x: 0, y: 10, width: 100, height: 20 },
        overflow: "clip",
      }),
    );

    expect(overflow.targets[0]!.placements[0]).toMatchObject({
      visibleRect: { x: 0, y: 0, width: 100, height: 20 },
      placement: { overflow: "clip" },
    });
    expect(
      overflow.targets[0]!.placements[0]!.transform.sourcePointToTarget({
        x: 50,
        y: 10,
      }),
    ).toEqual({ x: 50, y: 10 });

    expect(() =>
      createCanvasSceneModel(
        [flow],
        createSinglePlacementPlan({
          clip: { x: 0, y: 0, width: 100, height: 10 },
        }),
      ),
    ).toThrow(/does not cover source unit/i);
  });

  it("requires complete text source units without imposing translation-only geometry", () => {
    const wrapped = createTextFlow("abcdefghijk");
    expect(() =>
      createCanvasSceneModel(
        [wrapped],
        createSinglePlacementPlan({
          sourceRect: { x: 0, y: 0, width: 100, height: 10 },
          rect: { x: 0, y: 0, width: 50, height: 10 },
        }),
      ),
    ).toThrow(/contain every intersecting source unit completely/i);
    expect(() =>
      createCanvasSceneModel([wrapped], createSinglePlacementPlan()),
    ).toThrow(/does not cover source unit/i);

    const scaled = createCanvasSceneModel([createTextFlow()], {
      width: 200,
      height: 40,
      targets: [
        {
          id: "scaled",
          rect: { x: 0, y: 0, width: 200, height: 40 },
          placements: [
            {
              id: "scaled-instance",
              fragmentId: "scaled-fragment",
              flowId: "main-flow",
              sourceRect: { x: 0, y: 0, width: 100, height: 20 },
              rect: { x: 0, y: 0, width: 200, height: 40 },
            },
          ],
        },
      ],
    });
    expect(scaled.targets[0]!.placements[0]!.transform.kind).toBe(
      "rect-affine",
    );
  });

  it("covers a structural grid with no outer text lines as one source unit", () => {
    const flow = createStructuralFlow();
    const completePlan: CanvasPlacementPlan = {
      width: 100,
      height: 40,
      targets: [
        {
          id: "structural-target",
          rect: { x: 0, y: 0, width: 100, height: 40 },
          placements: [
            {
              id: "grid",
              fragmentId: "structural-fragment",
              flowId: flow.id,
              sourceRect: { x: 0, y: 0, width: 100, height: 40 },
              rect: { x: 0, y: 0, width: 100, height: 40 },
            },
          ],
        },
      ],
    };

    expect(() => createCanvasSceneModel([flow], completePlan)).not.toThrow();
    expect(() =>
      createCanvasSceneModel([flow], {
        width: 100,
        height: 20,
        targets: [
          {
            id: "cut-target",
            rect: { x: 0, y: 0, width: 100, height: 20 },
            placements: [
              {
                id: "cut",
                fragmentId: "cut-fragment",
                flowId: flow.id,
                sourceRect: { x: 0, y: 10, width: 100, height: 20 },
                rect: { x: 0, y: 0, width: 100, height: 20 },
              },
            ],
          },
        ],
      }),
    ).toThrow(/contain every intersecting source unit completely/i);
  });
});
