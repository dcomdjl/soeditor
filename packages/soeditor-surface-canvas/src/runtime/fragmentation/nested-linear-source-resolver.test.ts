import { describe, expect, it } from "vitest";

import {
  createCanvasFlowArtifactForTest,
  createCanvasSceneModelForTest,
} from "../../testing.js";
import {
  createBlockBoxGeometry,
  layoutUnpositionedBlockGrid,
  resolveCanvasBlockBoxStyle,
  stackBlocks,
  fragmentCanvasLinearFlow,
} from "@soeditor/render-kernel";
import type {
  FlowLayoutArtifact,
  UnpositionedBlock,
  CanvasFragmentBreakPolicy,
  CanvasLinearFlowFragmentationInput,
} from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";

const NESTED_BREAK_KEY = "nested-break";

describe("nested linear source resolution", () => {
  it("ends at the marked descendant line without postponing it to an outer grid seam", () => {
    const layout = nestedStructuralLayout();
    const flow = createCanvasFlowArtifactForTest({
      id: "nested-structure",
      layout,
    });
    const withoutBreak = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: fragmentainerAt(200),
    });
    expect(withoutBreak.fragments).toHaveLength(1);

    const withBreak = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt: fragmentainerAt(200),
      forcedBreakSourceKeys: new Set([NESTED_BREAK_KEY]),
    });
    expect(
      withBreak.fragments.map((fragment) => fragment.layoutFragment?.height),
    ).toEqual([20, 80]);
    // This is a cell-local boundary, so the outer flow can use the next column.
    expect(withBreak.fragments[0]?.breakCause).toBe("capacity");
    const scene = createCanvasSceneModelForTest([flow], {
      width: 100,
      height: 400,
      targets: withBreak.fragments.map((fragment, index) => {
        const artifact = fragment.layoutFragment!;
        return {
          id: `target:${index}`,
          rect: { x: 0, y: index * 200, width: 100, height: 200 },
          placements: [
            {
              id: `placement:${index}`,
              flowId: flow.id,
              fragmentId: fragment.id,
              fragment: artifact,
              sourceRect: {
                x: 0,
                y: 0,
                width: artifact.width,
                height: artifact.height,
              },
              rect: {
                x: 0,
                y: 0,
                width: artifact.width,
                height: artifact.height,
              },
            },
          ],
        };
      }),
    });
    const first = scene.sourceOccurrencesByBlockKey.get("nested-paragraph")!;
    expect(first).toHaveLength(1);
    expect(first[0]!.placement.address.targetId).toBe("target:0");
    const tail = scene.sourceOccurrencesByBlockKey.get("tail-paragraph")!;
    expect(tail.map((occurrence) => occurrence.sourceLineIndex)).toEqual([
      0, 1, 2, 3,
    ]);
    expect(
      tail.every(
        (occurrence) => occurrence.placement.address.targetId === "target:1",
      ),
    ).toBe(true);
  });

  it("fails fast for a break policy whose owner is not a top-level linear object", () => {
    const layout = nestedStructuralLayout();
    const policy: CanvasFragmentBreakPolicy = Object.freeze({
      breakBefore: "forced",
      breakInside: "auto",
      keepWithNext: false,
      minimumStartUnits: 1,
      minimumEndUnits: 1,
    });
    expect(() =>
      fragmentCanvasLinearFlow({
        flow: createCanvasFlowArtifactForTest({ id: "nested-policy", layout }),
        fragmentainerAt: fragmentainerAt(200),
        breakPolicies: new Map([["nested-paragraph", policy]]),
      }),
    ).toThrowError(
      "Canvas linear flow could not resolve break-policy owner identities: nested-paragraph",
    );
  });
});

function nestedStructuralLayout(): FlowLayoutArtifact {
  const options = createDeterministicLayoutOptions({
    contentWidth: 100,
    padding: 0,
    blockGap: 0,
    lineHeight: 20,
    unitWidth: 5,
  });
  const paragraph = createDeterministicUnpositionedBlock({
    key: "nested-paragraph",
    text: "nested content",
    options,
  });
  const nested: UnpositionedBlock = Object.freeze({
    ...paragraph,
    sourceRanges: Object.freeze([
      {
        key: NESTED_BREAK_KEY,
        type: "element" as const,
        start: 0,
        end: 1,
        sourceStart: 0,
        sourceEnd: 1,
        mapping: "identity" as const,
      },
    ]),
  });
  const tail = createDeterministicUnpositionedBlock({
    key: "tail-paragraph",
    text: "x".repeat(80),
    options,
  });
  const grid = layoutUnpositionedBlockGrid(
    {
      columnWidths: [100],
      minimumRowHeights: [0],
      cells: [
        {
          source: {
            key: "cell:0",
            row: 0,
            column: 0,
            fragmentation: { breakInside: "auto" },
          },
          intrinsicBlocks: [nested, tail],
        },
      ],
      cellPadding: 0,
      lineHeight: 20,
    },
    options,
  );
  const outer: UnpositionedBlock = Object.freeze({
    key: "outer-structure",
    type: "grid",
    text: "",
    box: createBlockBoxGeometry(resolveCanvasBlockBoxStyle(), 100, grid.height),
    textNodeKeys: Object.freeze([]),
    textNodeRanges: Object.freeze([]),
    grid,
  });
  return stackBlocks([outer], options);
}

function fragmentainerAt(
  blockSize: number,
): CanvasLinearFlowFragmentationInput["fragmentainerAt"] {
  return (index) =>
    Object.freeze({
      id: `frame-${index}`,
      rect: Object.freeze({ x: 0, y: 0, width: 100, height: blockSize }),
      blockSize,
      writingMode: "horizontal-tb",
    });
}
