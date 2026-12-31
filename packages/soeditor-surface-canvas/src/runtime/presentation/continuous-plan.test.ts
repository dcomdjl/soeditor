import { describe, expect, it } from "vitest";

import {
  createBlockFlowIndex,
  layoutUnpositionedBlockGrid,
  resizeBlockBoxGeometry,
  stackBlocks,
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  fragmentCanvasLinearFlow,
  canvasFlowPaintBounds,
  createCanvasSceneModel,
} from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  BlockAtomRun,
  BlockLayout,
  FlowLayoutArtifact,
} from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { createContinuousCanvasPlan } from "../composition/continuous-plan.js";

const layoutOptions = createDeterministicLayoutOptions({
  contentWidth: 40,
  padding: 0,
  lineHeight: 20,
  measureText: (text: string): number => text.length * 10,
});

function createFlowFromLayout(layout: FlowLayoutArtifact): CanvasFlowArtifact {
  const rootKey = "root";
  const unitKey = "root:unit";
  const objectKeys: string[] = [];
  const sourceKeys = new Set([rootKey]);
  const visit = (block: BlockLayout): void => {
    objectKeys.push(block.key);
    sourceKeys.add(block.key);
    for (const range of block.sourceRanges ?? []) sourceKeys.add(range.key);
    for (const cell of block.grid?.cells ?? []) {
      sourceKeys.add(cell.source.key);
      cell.blocks.forEach(visit);
    }
  };
  layout.blocks.forEach(visit);
  return createCanvasFlowArtifact({
    id: "core:continuous",
    storyId: "core:body",
    source: Object.freeze({
      rootKey,
      units: Object.freeze([
        Object.freeze({
          key: unitKey,
          nodeType: "fixture",
          sourceNodeKeys: Object.freeze([...sourceKeys]),
          objectKeys: Object.freeze(objectKeys),
        }),
      ]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys: sourceKeys,
      objectKeys: new Set(objectKeys),
      unitKeyByObjectKey: new Map(
        objectKeys.map((objectKey) => [objectKey, unitKey]),
      ),
    }),
    layout,
    visualExtents: Object.freeze({
      bounds: canvasFlowPaintBounds(layout),
    }),
  });
}

function createFlow(text: string): CanvasFlowArtifact {
  return createFlowFromLayout(
    stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "paragraph",
          text,
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    ),
  );
}

function arrangeContext(
  viewportHeight: number,
): Parameters<typeof createContinuousCanvasPlan>[2] {
  return Object.freeze({
    viewportWidth: 100,
    viewportHeight,
  });
}

function fragmentFlow(flow: CanvasFlowArtifact, blockSize: number) {
  return fragmentCanvasLinearFlow({
    flow,
    fragmentainerAt(index) {
      return Object.freeze({
        id: `core:continuous:${index}`,
        rect: Object.freeze({
          x: 0,
          y: 0,
          width: flow.metrics.inlineSize,
          height: blockSize,
        }),
        blockSize,
        writingMode: "horizontal-tb" as const,
      });
    },
  });
}

describe("Core continuous Canvas plan", () => {
  it("creates viewport-scale targets only at complete visual-line boundaries", () => {
    const flow = createFlow("abcdefghijklmnopqrstuvwxyz");
    const fragmentation = fragmentFlow(flow, 45);
    const plan = createContinuousCanvasPlan(
      [flow],
      fragmentation,
      arrangeContext(40),
    );

    expect(plan.targets.length).toBeGreaterThan(1);
    expect(() => createCanvasSceneModel([flow], plan)).not.toThrow();
    expect(
      plan.targets.every(
        (target) =>
          target.kind === "continuous" &&
          target.rect.height <= 60 &&
          target.placements.length === 1,
      ),
    ).toBe(true);
    expect(
      plan.targets.map((target) => target.placements[0]!.sourceRect.y),
    ).toEqual(fragmentation.fragments.map((fragment) => fragment.sourceStart));
    expect(
      plan.targets.map((target) => target.placements[0]!.fragmentId),
    ).toEqual(fragmentation.fragments.map((fragment) => fragment.id));
    for (const line of getCanvasFlowLayout(flow).blocks.flatMap(
      (block) => block.lines,
    )) {
      const coverageCount = plan.targets.filter((target) => {
        const source = target.placements[0]!.sourceRect;
        return (
          source.y <= line.y && source.y + source.height >= line.y + line.height
        );
      }).length;
      expect(coverageCount).toBe(1);
    }
  });

  it("maps a short canonical fragment through the complete flow extent", () => {
    const flow = createFlow("abc");
    const fragmentation = fragmentFlow(flow, 512);
    const plan = createContinuousCanvasPlan(
      [flow],
      fragmentation,
      arrangeContext(240),
    );

    expect(plan.targets).toHaveLength(1);
    expect(plan.height).toBe(240);
    expect(fragmentation.fragments[0]!.sourceEnd).toBe(flow.metrics.blockSize);
    expect(plan.targets[0]!.rect.height).toBe(flow.metrics.blockSize);
    expect(plan.targets[0]!.placements[0]!.sourceRect.height).toBe(
      flow.metrics.blockSize,
    );
    expect(() => createCanvasSceneModel([flow], plan)).not.toThrow();
  });

  it("extends the final backing target for block outer-shadow paint only", () => {
    const baseLayout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "shadowed",
          text: "abc",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const baseBlock = baseLayout.blocks[0]!;
    const shadowedBlock = Object.freeze({
      ...baseBlock,
      box: Object.freeze({
        ...baseBlock.box,
        style: Object.freeze({
          ...baseBlock.box.style,
          boxShadows: Object.freeze([
            Object.freeze({
              color: "rgba(0, 0, 0, 0.3)",
              offsetX: 90,
              offsetY: 12,
              blurRadius: 8,
            }),
          ]),
        }),
      }),
    }) satisfies BlockLayout;
    const blocks = Object.freeze([shadowedBlock]);
    const layout = Object.freeze({
      ...baseLayout,
      blocks,
      blockIndex: createBlockFlowIndex(blocks),
    });
    const flow = createFlowFromLayout(layout);
    const fragmentation = fragmentFlow(flow, 512);
    const plan = createContinuousCanvasPlan(
      [flow],
      fragmentation,
      arrangeContext(20),
    );
    const target = plan.targets[0]!;
    const placement = target.placements[0]!;
    const paintBounds = canvasFlowPaintBounds(layout);

    expect(flow.metrics.blockSize).toBe(baseLayout.height);
    expect(placement.sourceRect.height).toBe(baseLayout.height);
    expect(placement.rect.height).toBe(baseLayout.height);
    expect(target.rect.width).toBe(
      Math.max(0, -paintBounds.x) + paintBounds.x + paintBounds.width,
    );
    expect(target.rect.height).toBe(
      Math.max(0, -paintBounds.y) + paintBounds.y + paintBounds.height,
    );
    expect(plan.width).toBe(target.rect.width);
    expect(plan.height).toBe(target.rect.height);
    expect(() => createCanvasSceneModel([flow], plan)).not.toThrow();
  });

  it("insets placements so negative outer-shadow paint remains inside backing", () => {
    const baseLayout = stackBlocks(
      [
        createDeterministicUnpositionedBlock({
          key: "negative-shadow",
          text: "abc",
          options: layoutOptions,
        }),
      ],
      layoutOptions,
    );
    const baseBlock = baseLayout.blocks[0]!;
    const shadowedBlock = Object.freeze({
      ...baseBlock,
      box: Object.freeze({
        ...baseBlock.box,
        style: Object.freeze({
          ...baseBlock.box.style,
          boxShadows: Object.freeze([
            Object.freeze({
              color: "rgba(0, 0, 0, 0.3)",
              offsetX: -40,
              offsetY: -20,
              blurRadius: 4,
            }),
          ]),
        }),
      }),
    }) satisfies BlockLayout;
    const blocks = Object.freeze([shadowedBlock]);
    const layout = Object.freeze({
      ...baseLayout,
      blocks,
      blockIndex: createBlockFlowIndex(blocks),
    });
    const paintBounds = canvasFlowPaintBounds(layout);
    const flow = createFlowFromLayout(layout);
    const plan = createContinuousCanvasPlan(
      [flow],
      fragmentFlow(flow, 512),
      arrangeContext(20),
    );
    const target = plan.targets[0]!;
    const placement = target.placements[0]!;

    expect(paintBounds.x).toBeLessThan(0);
    expect(paintBounds.y).toBeLessThan(0);
    expect(placement.sourceRect).toEqual({
      x: 0,
      y: 0,
      width: flow.metrics.inlineSize,
      height: flow.metrics.blockSize,
    });
    expect(placement.rect.x).toBe(-paintBounds.x);
    expect(placement.rect.y).toBe(-paintBounds.y);
    expect(target.rect.width).toBe(
      Math.max(
        100,
        -paintBounds.x +
          Math.max(flow.metrics.inlineSize, paintBounds.x + paintBounds.width),
      ),
    );
    expect(target.rect.height).toBe(
      -paintBounds.y +
        Math.max(flow.metrics.blockSize, paintBounds.y + paintBounds.height),
    );
    expect(flow.metrics.blockSize).toBe(baseLayout.height);
    expect(() => createCanvasSceneModel([flow], plan)).not.toThrow();
  });

  it("tolerates sub-epsilon canonical source-end noise without accepting structural overflow", () => {
    const flow = createFlow("abcdefghijklmnopqrstuvwxyz");
    const fragmentation = fragmentFlow(flow, 45);
    const last = fragmentation.fragments.at(-1)!;
    const withSourceEnd = (sourceEnd: number) =>
      Object.freeze({
        ...fragmentation,
        fragments: Object.freeze([
          ...fragmentation.fragments.slice(0, -1),
          Object.freeze({ ...last, sourceEnd }),
        ]),
      });

    expect(() =>
      createContinuousCanvasPlan(
        [flow],
        withSourceEnd(flow.metrics.blockSize + Number.EPSILON),
        arrangeContext(40),
      ),
    ).not.toThrow();
    expect(() =>
      createContinuousCanvasPlan(
        [flow],
        withSourceEnd(flow.metrics.blockSize + 0.002),
        arrangeContext(40),
      ),
    ).toThrow(/invalid source range/);
  });

  it("maps canonical structural-grid fragments when the top-level block has no lines", () => {
    const base = createFlow("grid");
    const baseLayout = getCanvasFlowLayout(base);
    const original = baseLayout.blocks[0]!;
    const grid = layoutUnpositionedBlockGrid(
      {
        columnWidths: [baseLayout.width],
        minimumRowHeights: [25, 25, 25, 25],
        cellPadding: 0,
        lineHeight: 20,
        cells: Array.from({ length: 4 }, (_, row) => ({
          source: {
            key: `cell-${row}`,
            row,
            column: 0,
            fragmentation: { breakInside: "auto" as const },
          },
          intrinsicBlocks: [
            createDeterministicUnpositionedBlock({
              key: `cell-content-${row}`,
              text: "x",
              options: layoutOptions,
            }),
          ],
        })),
      },
      layoutOptions,
    );
    const intrinsic = Object.freeze({
      key: "grid",
      type: "grid",
      text: "",
      textNodeKeys: Object.freeze([]),
      textNodeRanges: Object.freeze([]),
      grid,
      box: resizeBlockBoxGeometry(original.box, baseLayout.width, grid.height),
    });
    const structural = stackBlocks([intrinsic], layoutOptions).blocks[0]!;
    const blocks = Object.freeze([structural]);
    const flow = createFlowFromLayout(
      Object.freeze({
        ...baseLayout,
        height: 100,
        blocks,
        blockIndex: createBlockFlowIndex(blocks),
      }),
    );
    const fragmentation = fragmentFlow(flow, 50);
    const plan = createContinuousCanvasPlan(
      [flow],
      fragmentation,
      arrangeContext(40),
    );

    expect(
      fragmentation.fragments.map((fragment) => [
        fragment.layoutFragment?.height,
        fragment.layoutFragment?.flowId,
      ]),
    ).toEqual([
      [50, flow.id],
      [50, flow.id],
    ]);
    expect(plan.targets).toHaveLength(2);
    expect(() => createCanvasSceneModel([flow], plan)).not.toThrow();
  });

  it("retains one canonical target for an empty flow", () => {
    const flow = createFlowFromLayout(stackBlocks([], layoutOptions));
    const fragmentation = fragmentFlow(flow, 45);
    const plan = createContinuousCanvasPlan(
      [flow],
      fragmentation,
      arrangeContext(120),
    );

    expect(fragmentation.fragments).toHaveLength(1);
    expect(plan.targets).toHaveLength(1);
    expect(plan.height).toBe(120);
    expect(() => createCanvasSceneModel([flow], plan)).not.toThrow();
  });

  it("expands a continuous target for an atom-only forced-overflow fragment", () => {
    const atom = Object.freeze({
      key: "atom",
      start: 0,
      end: 1,
      width: 40,
      height: 100,
      visualLayout: Object.freeze({
        width: 40,
        height: 100,
        parts: Object.freeze([]),
      }),
    }) satisfies BlockAtomRun;
    const flow = createFlowFromLayout(
      stackBlocks(
        [
          createDeterministicUnpositionedBlock({
            key: "atom-only",
            text: "\ufffc",
            atomRuns: Object.freeze([atom]),
            options: layoutOptions,
          }),
        ],
        layoutOptions,
      ),
    );
    const fragmentation = fragmentFlow(flow, 45);
    const plan = createContinuousCanvasPlan(
      [flow],
      fragmentation,
      arrangeContext(40),
    );

    expect(fragmentation.diagnostics).toEqual([
      expect.objectContaining({ code: "FRAGMENT_OVERFLOW" }),
    ]);
    expect(plan.targets).toHaveLength(1);
    expect(plan.targets[0]!.rect.height).toBeGreaterThan(45);
    expect(plan.targets[0]!.placements[0]!.overflow).toBeUndefined();
    expect(() => createCanvasSceneModel([flow], plan)).not.toThrow();
  });
});
