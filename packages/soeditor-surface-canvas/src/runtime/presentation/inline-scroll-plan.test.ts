import { describe, expect, it } from "vitest";
import {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  layoutUnpositionedBlockGrid,
  createBlockBoxGeometry,
  resolveCanvasBlockBoxStyle,
  stackBlocks,
  sourcePointForSceneTargetPoint,
  visualPlacementsForSceneSourcePoint,
  compileCanvasPrimitiveDisplayList,
} from "@soeditor/render-kernel";
import { createCanvasSceneModelForTest as createCanvasSceneModel } from "../../testing.js";
import type { UnpositionedBlock } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { compileCanvasInlineScrollScene } from "./inline-scroll-plan.js";

function fixture(paged = true, nested = false) {
  const options = createDeterministicLayoutOptions({
    contentWidth: 120,
    padding: 0,
    lineHeight: 20,
    blockGap: 8,
  });
  const text = (key: string) =>
    createDeterministicUnpositionedBlock({ key, text: key, options });
  const grid = layoutUnpositionedBlockGrid(
    {
      columnWidths: [100, 100, 100],
      inlineOverflow: "scroll",
      minimumRowHeights: [40],
      cells: [0, 1, 2].map((column) => ({
        source: { key: `cell-${column}`, row: 0, column },
        intrinsicBlocks: [text(`text-${column}`)],
      })),
      cellPadding: 0,
      lineHeight: 20,
    },
    nested ? { ...options, contentWidth: 108 } : options,
  );
  const base = text("grid");
  const {
    paragraph: _paragraph,
    paragraphResource: _resource,
    ...structural
  } = base;
  let table: UnpositionedBlock = {
    ...structural,
    box: createBlockBoxGeometry(
      resolveCanvasBlockBoxStyle({
        padding: { top: 0, right: 0, bottom: 8, left: 0 },
      }),
      nested ? 108 : 120,
      grid.height,
    ),
    grid,
  };
  if (nested) {
    const wrapper = layoutUnpositionedBlockGrid(
      {
        columnWidths: [108],
        minimumRowHeights: [0],
        cells: [
          {
            source: { key: "wrapper", row: 0, column: 0 },
            intrinsicBlocks: [table],
          },
        ],
        cellPadding: 0,
        lineHeight: 20,
      },
      options,
    );
    table = {
      ...structural,
      key: "wrapper",
      box: createBlockBoxGeometry(
        resolveCanvasBlockBoxStyle({
          padding: 4,
          border: {
            left: { width: 2, paint: { kind: "solid", color: "#ff0000" } },
            right: { width: 2, paint: { kind: "solid", color: "#ff0000" } },
          },
        }),
        108,
        wrapper.height,
      ),
      grid: wrapper,
    };
  }
  const layout = stackBlocks([text("before"), table, text("after")], options);
  const keys = [
    "before",
    "grid",
    "after",
    "text-0",
    "text-1",
    "text-2",
    "wrapper",
  ];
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
          key: "unit",
          nodeType: "fixture",
          sourceNodeKeys: ["root"],
          objectKeys: keys,
        },
      ],
    },
    dependencies: {
      sourceNodeKeys: new Set(["root"]),
      objectKeys: new Set(keys),
      unitKeyByObjectKey: new Map(keys.map((key) => [key, "unit"])),
    },
  });
  const scene = createCanvasSceneModel([flow], {
    width: paged ? 120 : layout.width,
    height: layout.height,
    targets: [
      {
        id: "target",
        kind: paged ? "page" : "continuous",
        rect: {
          x: 0,
          y: 0,
          width: paged ? 120 : layout.width,
          height: layout.height,
        },
        placements: [
          {
            id: "body",
            fragmentId: "fragment",
            flowId: "flow",
            sourceRect: {
              x: 0,
              y: 0,
              width: layout.width,
              height: layout.height,
            },
            rect: { x: 0, y: 0, width: layout.width, height: layout.height },
            ...(paged
              ? {
                  overflow: "clip" as const,
                  clip: { x: 0, y: 0, width: 120, height: layout.height },
                }
              : {}),
          },
        ],
      },
    ],
  });
  const block = nested
    ? layout.blocks[1]!.grid!.cells[0]!.blocks[0]!
    : layout.blocks[1]!;
  return { scene, flow, layout, block };
}

describe("Canvas inline grid scroll placements", () => {
  it("rejects stale render scopes and incomplete source partitions", () => {
    const f = fixture();
    const target = f.scene.plan.targets[0]!;
    const placement = target.placements[0]!;
    const scoped = (key: string) => ({
      ...f.scene.plan,
      targets: [
        {
          ...target,
          placements: [
            { ...placement, renderScope: { kind: "subtree" as const, key } },
          ],
        },
      ],
    });
    expect(() =>
      createCanvasSceneModel(f.scene.flows, scoped("deleted")),
    ).toThrow("current layout subtree");
    expect(() => createCanvasSceneModel(f.scene.flows, scoped("grid"))).toThrow(
      "does not cover source unit",
    );
  });
  it("retains the accepted inline transform scale independently of Surface zoom", () => {
    const f = fixture();
    const original = f.scene.plan.targets[0]!;
    const scaled = createCanvasSceneModel(f.scene.flows, {
      ...f.scene.plan,
      width: 240,
      targets: [
        {
          ...original,
          rect: { ...original.rect, width: 240 },
          placements: original.placements.map((placement) => ({
            ...placement,
            rect: { ...placement.rect, width: placement.rect.width * 2 },
            clip: { x: 0, y: 0, width: 240, height: original.rect.height },
          })),
        },
      ],
    });
    const result = compileCanvasInlineScrollScene(
      scaled,
      new Map([["grid", 180]]),
      false,
    );
    expect(result.viewports[0]!.inlineScale).toBe(2);
    expect(result.viewports[0]!.rect.width).toBe(240);
    const point = { x: 220, y: f.block.box.contentBox.y + 10 };
    const visual = visualPlacementsForSceneSourcePoint(
      result.scene,
      "flow",
      point,
    )[0]!;
    expect(visual.targetPoint.x).toBe(80);
    expect(
      sourcePointForSceneTargetPoint(result.scene, "target", visual.targetPoint)
        ?.sourcePoint,
    ).toEqual(point);
  });
  it("retains fixed tracks and canonical layout while scrolling only the wide table", () => {
    const f = fixture();
    const result = compileCanvasInlineScrollScene(
      f.scene,
      new Map([["grid", 180]]),
      false,
    );
    expect(getCanvasFlowLayout(result.scene.flows[0]!)).toBe(f.layout);
    expect(
      result.scene.stories[0]!.layout.blocks[1]!.grid!.columnOffsets,
    ).toEqual([0, 100, 200, 300]);
    expect(result.viewports[0]).toMatchObject({
      gridKey: "grid",
      contentWidth: 300,
      viewportWidth: 120,
      offset: 180,
    });
    const point = { x: 220, y: f.block.box.contentBox.y + 10 };
    const visual = visualPlacementsForSceneSourcePoint(
      result.scene,
      "flow",
      point,
    )[0]!;
    expect(visual.targetPoint.x).toBe(40);
    expect(
      sourcePointForSceneTargetPoint(result.scene, "target", visual.targetPoint)
        ?.sourcePoint,
    ).toEqual(point);
    const beforePoint = { x: 10, y: 10 };
    expect(
      visualPlacementsForSceneSourcePoint(result.scene, "flow", beforePoint)[0]!
        .targetPoint,
    ).toEqual(beforePoint);
  });

  it("provides table-local overflow without widening the continuous document", () => {
    const f = fixture(false);
    const result = compileCanvasInlineScrollScene(f.scene, new Map(), true);
    expect(result.scene.plan.width).toBe(120);
    expect(result.scene.targets[0]!.target.rect.width).toBe(120);
    expect(result.viewports).toHaveLength(1);
  });

  it("resolves a wide table inside a structural container through the same scene mapping", () => {
    const f = fixture(true, true);
    const result = compileCanvasInlineScrollScene(
      f.scene,
      new Map([["grid", 180]]),
      false,
    );
    expect(result.viewports).toHaveLength(1);
    const point = { x: 220, y: f.block.box.contentBox.y + 10 };
    const visual = visualPlacementsForSceneSourcePoint(
      result.scene,
      "flow",
      point,
    )[0]!;
    expect(visual.targetPoint.x).toBe(40);
    expect(
      sourcePointForSceneTargetPoint(result.scene, "target", visual.targetPoint)
        ?.sourcePoint,
    ).toEqual(point);
  });

  it("keeps the containing box border fixed across the full table height", () => {
    const f = fixture(true, true);
    const result = compileCanvasInlineScrollScene(
      f.scene,
      new Map([["grid", 180]]),
      false,
    );
    const parent = f.layout.blocks[1]!;
    let paintedHeight = 0;
    for (const placement of result.scene.targets[0]!.placements) {
      const display = compileCanvasPrimitiveDisplayList({
        pass: "foreground",
        layout: placement.layout,
        cssWidth: 120,
        cssHeight: f.layout.height,
        dpr: 1,
        zoom: 1,
        color: "#000000",
        background: "#ffffff",
        caret: null,
        selection: null,
        showCaret: false,
        sourceRect: placement.placement.sourceRect,
        sourceToTargetMatrix: placement.transform.sourceToTargetMatrix!,
        targetClip: placement.visibleRect,
      });
      for (const command of display.commands) {
        if (command.kind !== "box-border-side" || command.side !== "right")
          continue;
        const rect = placement.transform.sourceRectToTargetBounds(command.rect);
        const clip = placement.visibleRect;
        if (rect.x + rect.width <= clip.x || rect.x >= clip.x + clip.width)
          continue;
        paintedHeight += Math.max(
          0,
          Math.min(rect.y + rect.height, clip.y + clip.height) -
            Math.max(rect.y, clip.y),
        );
      }
    }
    expect(paintedHeight).toBe(parent.box.borderBox.height);
  });

  it("clamps obsolete offsets when the table shrinks and keeps the viewport on its accepted source slice", () => {
    const f = fixture();
    const result = compileCanvasInlineScrollScene(
      f.scene,
      new Map([["grid", 999]]),
      false,
    );
    expect(result.viewports[0]!.offset).toBe(180);
    expect(result.viewports[0]!.rect.width).toBe(120);
  });
});
