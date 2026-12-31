import { describe, expect, it } from "vitest";
import {
  createCanvasFlowArtifact,
  composeCanvasFlowLayout,
  layoutCanvasProjectionUnit,
  editableBlocksInBlocks,
  hitTestLayout,
  gridCellPathForBlockKey,
  fragmentCanvasLinearFlow,
  createCanvasSceneModel,
  sourcePointForSceneTargetPoint,
  compileCanvasPrimitiveDisplayList,
} from "@soeditor/render-kernel";
import type {
  CanvasBlockContainer,
  CanvasProjectionUnit,
} from "@soeditor/render-kernel";
import { createDeterministicLayoutOptions } from "./layout.test-support.js";

function fixture(empty = false) {
  const border = {
    paint: { kind: "solid" as const, color: "#123456" },
    width: 1,
  };
  const projection: CanvasBlockContainer = {
    kind: "block-container",
    key: "outer",
    blockType: "fixture-container",
    boxStyle: {
      padding: 5,
      border: { top: border, right: border, bottom: border, left: border },
      background: { kind: "solid", color: "#abcdef" },
    },
    children: [
      {
        kind: "block-container",
        key: "inner",
        blockType: "fixture-container",
        boxStyle: { padding: 3 },
        children: empty
          ? []
          : [
              {
                kind: "block",
                key: "paragraph",
                blockType: "paragraph",
                children: [
                  {
                    kind: "text",
                    key: "text",
                    text: "abcdefghijklmnopqrstuvwx",
                    format: 0,
                    style: "",
                  },
                ],
              },
            ],
      },
    ],
  };
  const options = createDeterministicLayoutOptions({
    contentWidth: 98,
    padding: 4,
    lineHeight: 20,
    blockGap: 0,
  });
  const unit: CanvasProjectionUnit = {
    rootKey: "outer",
    rootType: "fixture-container",
    projection,
    capabilities: {
      editing: "editable",
      ime: "text",
      readonlyNodeTypes: [],
      imeUnsupportedNodeTypes: [],
    },
    readonlyNodeKeys: [],
    imeUnsupportedNodeKeys: [],
    unsupportedNodes: [],
  };
  const layout = composeCanvasFlowLayout(
    [layoutCanvasProjectionUnit(unit, options)],
    options,
  );
  const keys = ["outer", "inner", "paragraph", "text"];
  const flow = createCanvasFlowArtifact({
    id: "flow",
    storyId: "story",
    layout,
    visualExtents: {
      bounds: { x: 0, y: 0, width: layout.width, height: layout.height },
    },
    source: {
      rootKey: "root",
      units: [
        {
          key: "outer",
          nodeType: "fixture-container",
          sourceNodeKeys: keys,
          objectKeys: keys,
        },
      ],
    },
    dependencies: {
      sourceNodeKeys: new Set(["root", ...keys]),
      objectKeys: new Set(keys),
      unitKeyByObjectKey: new Map(keys.map((key) => [key, "outer"])),
    },
  });
  return { layout, flow };
}

describe("structural block-container boxes", () => {
  it("retains an empty structural source without inventing paragraph content", () => {
    const { layout, flow } = fixture(true);
    const leaf = editableBlocksInBlocks(layout.blocks)[0]!;
    expect(leaf.key).toBe("inner");
    expect(leaf.paragraph).toBeUndefined();
    expect(leaf.text).toBe("");
    const fragments = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt(index) {
        return index > 1
          ? null
          : {
              id: `empty-${index}`,
              rect: { x: 0, y: 0, width: 106, height: 40 },
              blockSize: 40,
              writingMode: "horizontal-tb",
            };
      },
    });
    expect(fragments.completed).toBe(true);
    expect(fragments.fragments).toHaveLength(1);
    const fragment = fragments.fragments[0]!;
    const receipt = fragment.layoutFragment!;
    const scene = createCanvasSceneModel([flow], {
      width: 106,
      height: 40,
      targets: [
        {
          id: "empty",
          rect: { x: 0, y: 0, width: 106, height: 40 },
          placements: [
            {
              id: "empty-placement",
              fragmentId: fragment.id,
              flowId: flow.id,
              fragment: receipt,
              sourceRect: {
                x: 0,
                y: 0,
                width: receipt.width,
                height: receipt.height,
              },
              rect: {
                x: 0,
                y: 0,
                width: receipt.width,
                height: receipt.height,
              },
            },
          ],
        },
      ],
    });
    expect(scene.sourceOccurrencesByBlockKey.get("inner")).toHaveLength(1);
    expect(scene.sourceOccurrencesByBlockKey.get("paragraph")).toBeUndefined();
  });

  it("owns nested rectangles and narrows real paragraph width without introducing text sources", () => {
    const { layout } = fixture();
    const outer = layout.blocks[0]!;
    expect(outer.structuralContainer).toBe(true);
    expect(outer.paragraph).toBeUndefined();
    expect(outer.box.borderBox).toEqual({ x: 4, y: 4, width: 98, height: 78 });
    const leaf = editableBlocksInBlocks(layout.blocks)[0]!;
    expect(leaf.box.contentBox).toEqual({
      x: 13,
      y: 13,
      width: 80,
      height: 60,
    });
    expect(leaf.lines).toHaveLength(3);
    expect(gridCellPathForBlockKey(layout, leaf.key)).toEqual([]);
    expect(hitTestLayout(layout, 14, 24)?.gridPath).toEqual([]);
    expect(hitTestLayout(layout, 14, 24)?.block.key).toBe("paragraph");
    const paint = compileCanvasPrimitiveDisplayList({
      layout,
      pass: "background",
      dpr: 1,
      zoom: 1,
      cssWidth: layout.width,
      cssHeight: layout.height,
      color: "#000000",
      background: "#ffffff",
      caret: null,
      selection: null,
      showCaret: false,
    });
    expect(JSON.stringify(paint.commands)).toContain("#abcdef");
  });

  it("reserves nested frame capacity on every page and maps accepted fragment hits to real sources", () => {
    const { flow } = fixture();
    const fragmented = fragmentCanvasLinearFlow({
      flow,
      fragmentainerAt(index) {
        return index > 5
          ? null
          : {
              id: `page-${index}`,
              rect: { x: 0, y: 0, width: 106, height: 40 },
              blockSize: 40,
              writingMode: "horizontal-tb",
            };
      },
    });
    expect(fragmented.completed).toBe(true);
    expect(fragmented.fragments).toHaveLength(3);
    expect(
      fragmented.fragments.map((fragment) => fragment.layoutFragment?.height),
    ).toEqual([38, 38, 38]);
    const scene = createCanvasSceneModel([flow], {
      width: 106,
      height: 160,
      targets: fragmented.fragments.map((fragment, index) => ({
        id: `page-${index}`,
        rect: { x: 0, y: index * 60, width: 106, height: 40 },
        placements: [
          {
            id: `placement-${index}`,
            fragmentId: fragment.id,
            flowId: flow.id,
            sourceRect: {
              x: 0,
              y: 0,
              width: fragment.layoutFragment!.width,
              height: fragment.layoutFragment!.height,
            },
            rect: {
              x: 0,
              y: 0,
              width: fragment.layoutFragment!.width,
              height: fragment.layoutFragment!.height,
            },
            fragment: fragment.layoutFragment!,
          },
        ],
      })),
    });
    for (const [index, target] of scene.targets.entries()) {
      const placement = target.placements[0]!;
      const box = placement.layout.blocks[0]!.box;
      expect(box.borderBox).toEqual({ x: 4, y: 0, width: 98, height: 38 });
      const leaf = editableBlocksInBlocks(placement.layout.blocks)[0]!;
      expect(leaf.lines).toHaveLength(1);
      expect(leaf.lines[0]!.y).toBe(9);
      expect(leaf.lines[0]!.x).toBe(13);
      expect(hitTestLayout(placement.layout, 14, 19)?.block.key).toBe(
        "paragraph",
      );
      expect(
        sourcePointForSceneTargetPoint(scene, target.target.id, {
          x: 14,
          y: 19,
        })?.address.flowId,
      ).toBe(flow.id);
      expect(leaf.lines[0]!.startOffset).toBe(index * 8);
    }
  });
});
