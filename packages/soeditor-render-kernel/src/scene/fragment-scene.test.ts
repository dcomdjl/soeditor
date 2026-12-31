import { describe, expect, it } from "vitest";
import { fragmentGridBlock } from "../fragmentation/grid-fragmentation.js";
import {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
} from "../flow/artifact.js";
import {
  createCanvasFlowFragmentArtifact,
  type CanvasFragmentSourceOccurrence,
} from "../flow/fragment-artifact.js";
import {
  createBlockBoxGeometry,
  resolveCanvasBlockBoxStyle,
} from "../layout/block-box.js";
import { hitTestLayout } from "../layout/hit-test.js";
import { canvasFragmentIncludesBlockEnd } from "../paint/display-list-damage.js";
import { createBlockFlowIndex } from "../layout/flow-index.js";
import { translateBlockLayout } from "../layout/translate-layout.js";
import type {
  BlockLayout,
  BlockLine,
  DocumentLayout,
  FlowLayoutArtifact,
} from "../layout/types.js";
import type { BlockCaretOccurrence } from "../layout/offset-geometry.js";
import { compileParagraphRasterDisplayList } from "../paint/paragraph-raster-display-list.js";
import { createCanvasSceneModel as buildScene } from "./model.js";
import { assertCanvasSceneInvariantsForTest } from "./invariants.js";
import { validateCanvasPlacementPlan } from "./placement-plan-validation.js";

/** Validate the plan once, build the Scene, then assert its coverage invariants. */
function createCanvasSceneModel(
  ...[flows, plan]: Parameters<typeof buildScene>
): ReturnType<typeof buildScene> {
  validateCanvasPlacementPlan(flows, plan);
  const scene = buildScene(flows, plan);
  assertCanvasSceneInvariantsForTest(scene);
  return scene;
}
import {
  preferredVisualPlacementForSceneCaretOccurrence,
  preferredVisualPlacementForSceneSourcePoint,
  sourcePointForSceneTargetPoint,
  visualPlacementsForSceneSourcePoint,
  visualPlacementsForSceneCaretOccurrence,
} from "./source-map.js";

function paragraph(
  key: string,
  x: number,
  y: number,
  lineHeight: number,
): BlockLayout {
  const lines = Object.freeze(
    [0, 1].map((index) =>
      Object.freeze({
        paragraphId: key,
        fontRevision: 0,
        lineIndex: index,
        text: key,
        x,
        y: y + index * lineHeight,
        width: 80,
        height: lineHeight,
        nativeRect: {
          x,
          y: y + index * lineHeight,
          width: 80,
          height: lineHeight,
        },
        ascent: lineHeight,
        descent: 0,
        baseline: y + (index + 1) * lineHeight,
        nativeAscent: lineHeight,
        nativeDescent: 0,
        nativeBaseline: y + (index + 1) * lineHeight,
        startOffset: index,
        displayEnd: index + 1,
        endExcludingWhitespace: index + 1,
        endOffset: index + 1,
        hardBreak: false,
      }),
    ),
  ) satisfies readonly BlockLine[];
  const box = createBlockBoxGeometry(
    resolveCanvasBlockBoxStyle(),
    80,
    lineHeight * 2,
  );
  const intrinsic = {
    key,
    type: "paragraph",
    text: key.repeat(2),
    box,
    textNodeKeys: [],
    textNodeRanges: [],
  } as unknown as BlockLayout["intrinsic"];
  return Object.freeze({
    ...intrinsic,
    sourceRanges: [
      {
        key: `text-${key}`,
        type: "text",
        start: 0,
        end: 2,
        sourceStart: 0,
        sourceEnd: 2,
        mapping: "identity",
      },
    ],
    lines,
    box: {
      ...box,
      marginBox: { x, y, width: 80, height: lineHeight * 2 },
      borderBox: { x, y, width: 80, height: lineHeight * 2 },
      paddingBox: { x, y, width: 80, height: lineHeight * 2 },
      contentBox: { x, y, width: 80, height: lineHeight * 2 },
    },
    paragraph: {
      id: key,
      fontRevision: 0,
      disposed: false,
      width: 80,
      height: lineHeight * 2,
    },
    paragraphOrigin: { x, y },
    paragraphResource: { artifact: { disposed: false } },
    intrinsic,
  }) as unknown as BlockLayout;
}

function grid(blocks: readonly BlockLayout[], height: number): BlockLayout {
  const box = createBlockBoxGeometry(resolveCanvasBlockBoxStyle(), 180, height);
  return Object.freeze({
    key: "grid",
    type: "grid",
    text: "",
    lines: [],
    textNodeKeys: [],
    textNodeRanges: [],
    box,
    grid: {
      width: 180,
      height,
      columnOffsets: [0, 100, 180],
      rowOffsets: [0, height],
      cells: blocks.map((block, column) => ({
        source: {
          key: `cell-${column}`,
          row: 0,
          column,
          rowSpan: 1,
          colSpan: 1,
          fragmentation: { breakInside: "auto" },
          verticalAlign: column === 0 ? "center" : "start",
        },
        rect: { x: column * 100, y: 0, width: 80, height },
        contentRect: { x: column * 100, y: 0, width: 80, height },
        blocks: [block],
      })),
    },
    intrinsic: {
      key: "grid",
      type: "grid",
      text: "",
      textNodeKeys: [],
      textNodeRanges: [],
      box,
      grid: {
        minimumRowHeights: [0],
        rowOffsets: [0, height],
        columnOffsets: [0, 100, 180],
        cellPadding: 0,
        lineHeight: 20,
      },
    },
  }) as unknown as BlockLayout;
}

function layout(
  blocks: readonly BlockLayout[],
  height: number,
): DocumentLayout {
  return Object.freeze({
    contentWidth: 180,
    width: 180,
    height,
    blocks,
    blockIndex: createBlockFlowIndex(blocks),
    padding: 0,
    lineHeight: 20,
    blockGap: 0,
    textStyle: {
      fontFamilies: ["test"],
      fontSize: 20,
      color: { red: 0, green: 0, blue: 0, alpha: 1 },
    },
  });
}

function flowForLayout(
  sourceLayout: FlowLayoutArtifact,
  objectKeys: readonly string[],
) {
  return createCanvasFlowArtifact({
    id: "flow",
    storyId: "story",
    layout: sourceLayout,
    visualExtents: {
      bounds: {
        x: 0,
        y: 0,
        width: sourceLayout.width,
        height: sourceLayout.height,
      },
    },
    source: {
      rootKey: "root",
      units: [
        {
          key: "unit",
          nodeType: "fixture",
          sourceNodeKeys: ["root"],
          objectKeys,
        },
      ],
    },
    dependencies: {
      sourceNodeKeys: new Set(["root"]),
      objectKeys: new Set(objectKeys),
      unitKeyByObjectKey: new Map(objectKeys.map((key) => [key, "unit"])),
    },
  });
}

function fixture(boundarySource = false) {
  const a = paragraph("a", 0, 0, 20);
  const originalB = paragraph("b", 100, 9, 31);
  const b = boundarySource
    ? Object.freeze({
        ...originalB,
        sourceRanges: [
          {
            key: "owner-b",
            type: "element" as const,
            start: 0,
            end: 1,
            sourceStart: 0,
            sourceEnd: 0,
            mapping: "node-boundary" as const,
            boundaryEdge: "before" as const,
          },
          {
            key: "owner-b",
            type: "element" as const,
            start: 1,
            end: 2,
            sourceStart: 0,
            sourceEnd: 0,
            mapping: "node-boundary" as const,
            boundaryEdge: "after" as const,
          },
        ],
      })
    : originalB;
  const sourceLayout = Object.freeze({
    ...layout([grid([a, b], 71)], 71),
    coordinateSpace: "flow-local" as const,
  });
  const flow = flowForLayout(sourceLayout, ["grid", "a", "b"]);
  const pages = [0, 1].map((lineIndex) => {
    const occurrences: CanvasFragmentSourceOccurrence[] = [];
    const fragments = [a, b].map((sourceBlock) => {
      const sourceLine = sourceBlock.lines[lineIndex]!;
      const localY = sourceBlock === a ? 5.5 : 0;
      const translated = translateBlockLayout(
        sourceBlock,
        0,
        localY - sourceLine.y,
      );
      const fragmentLine = translated.lines[lineIndex]!;
      const fragmentRect = {
        x: fragmentLine.x,
        y: fragmentLine.y,
        width: fragmentLine.width,
        height: fragmentLine.height,
      };
      const localBox = { ...fragmentRect };
      const fragmentBlock: BlockLayout = Object.freeze({
        ...translated,
        lines: Object.freeze([fragmentLine]),
        box: Object.freeze({
          ...translated.box,
          marginBox: localBox,
          borderBox: localBox,
          paddingBox: localBox,
          contentBox: localBox,
          fragmentPaint: {
            sourceRect: translated.box.borderBox,
            fragmentRect,
            clipRect: fragmentRect,
            contentRect: fragmentRect,
            blockStart:
              lineIndex === 0 ? ("source" as const) : ("suppress" as const),
            blockEnd:
              lineIndex === 1 ? ("source" as const) : ("suppress" as const),
          },
        }),
      });
      occurrences.push({
        sourceBlock,
        sourceRect: {
          x: sourceLine.x,
          y: sourceLine.y,
          width: sourceLine.width,
          height: sourceLine.height,
        },
        fragmentRect,
        sourceLineIndex: lineIndex,
        fragmentLineIndex: 0,
        startOffset: sourceLine.startOffset,
        endOffset: sourceLine.endOffset,
        role: "canonical",
      });
      return fragmentBlock;
    });
    const fragmentLayout = layout([grid(fragments, 31)], 31);
    const artifact = createCanvasFlowFragmentArtifact({
      id: `fragment-${lineIndex}`,
      flow,
      layout: fragmentLayout,
      occurrences,
    });
    return { artifact, fragmentLayout, occurrences };
  });
  const plan = {
    width: 180,
    height: 131,
    targets: pages.map((page, index) => ({
      id: `page-${index}`,
      rect: { x: 0, y: index * 100, width: 180, height: 31 },
      placements: [
        {
          id: "body",
          flowId: flow.id,
          fragmentId: page.artifact.id,
          fragment: page.artifact,
          sourceRect: { x: 0, y: 0, width: 180, height: 31 },
          rect: { x: 0, y: 0, width: 180, height: 31 },
        },
      ],
    })),
  };
  return { a, b, flow, sourceLayout, pages, plan };
}

describe("independent fragment scene geometry", () => {
  it("limits ordinary page intersections to nearby blocks and preserves split lines", () => {
    let reads = 0;
    const blocks = Array.from({ length: 120 }, (_, index) =>
      paragraph(String(index), 0, index * 40, 20),
    );
    const flow = flowForLayout(
      { ...layout(blocks, 4800), coordinateSpace: "flow-local" },
      blocks.map(({ key }) => key),
    );
    const scene = buildScene([flow], {
      width: 180,
      height: 4800,
      targets: Array.from({ length: 80 }, (_, page) => ({
        id: String(page),
        rect: { x: 0, y: page * 60, width: 180, height: 60 },
        placements: [
          {
            id: "body",
            fragmentId: String(page),
            flowId: flow.id,
            sourceRect: {
              get x() {
                reads++;
                return 0;
              },
              y: page * 60,
              width: 180,
              height: 60,
            },
            rect: { x: 0, y: 0, width: 180, height: 60 },
          },
        ],
      })),
    });
    expect(reads).toBeLessThan(80 * 30);
    expect(scene.sourceOccurrencesByBlockKey.size).toBe(blocks.length);
    for (const [index, block] of blocks.entries()) {
      const occurrences = scene.sourceOccurrencesByBlockKey.get(block.key)!;
      expect(
        occurrences.map(({ placement }) => placement.address.targetId),
      ).toEqual(
        [0, 1].map((line) => String(Math.floor((index * 2 + line) / 3))),
      );
      expect(
        occurrences.every(({ sourceBlock }) => sourceBlock === block),
      ).toBe(true);
    }
  });

  it("keeps overlapping floats, overflow, scopes, and repeated placement order", () => {
    const floating = {
      ...paragraph("float", 0, 0, 60),
      float: { side: "left" as const, gap: 0 },
    };
    const body = paragraph("body", 100, 0, 20);
    const overhang = paragraph("overhang", 100, 40, 20);
    const short = {
      ...overhang,
      box: {
        ...overhang.box,
        marginBox: { ...overhang.box.marginBox, height: 10 },
      },
    };
    const blocks = [floating, body, short, paragraph("next", 100, 50, 20)];
    const flow = flowForLayout(
      { ...layout(blocks, 120), coordinateSpace: "flow-local" },
      blocks.map(({ key }) => key),
    );
    const rect = { x: 0, y: 0, width: 180, height: 20 };
    const scene = buildScene([flow], {
      width: 180,
      height: 60,
      targets: [60, 0, 60].map((y, page) => ({
        id: String(page),
        rect: { ...rect, y: page * 20 },
        placements: [
          {
            id: "body",
            fragmentId: String(page),
            flowId: flow.id,
            sourceRect: { ...rect, y },
            rect,
            ...(page === 2
              ? { renderScope: { kind: "subtree" as const, key: "float" } }
              : {}),
          },
        ],
      })),
    });
    const targets = (key: string) =>
      scene.sourceOccurrencesByBlockKey
        .get(key)
        ?.map(({ placement }) => placement.address.targetId);
    expect(targets("float")).toEqual(["0", "1", "2"]);
    expect(targets("overhang")).toEqual(["0"]);
    expect(targets("body")).toEqual(["1"]);
    expect(targets("next")).toEqual(["0", "0"]);
  });

  it("indexes only the authenticated occurrences owned by each physical source slice", () => {
    const { flow, plan } = fixture();
    const sliced = {
      ...plan,
      targets: plan.targets.map((target) => ({
        ...target,
        placements: [0, 100].map((x, index) => ({
          ...target.placements[0]!,
          id: `slice-${index}`,
          sourceRect: { x, y: 0, width: index === 0 ? 100 : 80, height: 31 },
          rect: { x, y: 0, width: index === 0 ? 100 : 80, height: 31 },
        })),
      })),
    };
    const scene = createCanvasSceneModel([flow], sliced);
    expect(scene.sourceOccurrencesByBlockKey.get("a")).toHaveLength(2);
    expect(scene.sourceOccurrencesByBlockKey.get("b")).toHaveLength(2);
    expect(
      scene.sourceOccurrencesByBlockKey
        .get("a")!
        .every((item) => item.placement.placement.id === "slice-0"),
    ).toBe(true);
    expect(
      scene.sourceOccurrencesByBlockKey
        .get("b")!
        .every((item) => item.placement.placement.id === "slice-1"),
    ).toBe(true);
  });
  it("uses canonical measured source identity for rectangular placements without a sidecar", () => {
    const { flow } = fixture();
    const rect = {
      x: 0,
      y: 0,
      width: flow.metrics.inlineSize,
      height: flow.metrics.blockSize,
    };
    const scene = createCanvasSceneModel([flow], {
      width: rect.width,
      height: rect.height,
      targets: [
        {
          id: "whole",
          rect,
          placements: [
            {
              id: "whole",
              fragmentId: "whole",
              flowId: flow.id,
              sourceRect: rect,
              rect,
            },
          ],
        },
      ],
    });
    expect(
      preferredVisualPlacementForSceneSourcePoint(scene, flow.id, {
        x: 10,
        y: 1,
      }),
    ).not.toBeNull();
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        { x: 10, y: 1 },
        {},
        { key: "text-a", type: "text", offset: 0 },
      ),
    ).not.toBeNull();
    expect(
      preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        { x: 10, y: 1 },
        {},
        { key: "unknown", type: "text", offset: 0 },
      ),
    ).toBeNull();
  });

  it.each(["sourceStart", "sourceEnd", "mapping"])(
    "rejects incomplete placement source ownership missing %s",
    (field) => {
      const { flow, a, plan } = fixture();
      const range = { ...a.sourceRanges![0]! };
      Reflect.deleteProperty(range, field);
      expect(() =>
        createCanvasSceneModel([flow], {
          ...plan,
          targets: plan.targets.map((target) => ({
            ...target,
            placements: target.placements.map((placement) => ({
              ...placement,
              sourceOwnership: [{ ownerKey: a.key, sourceRanges: [range] }],
            })),
          })),
        }),
      ).toThrow(/explicit valid source offsets and mapping/);
    },
  );
  it("maps parallel source lines through their own physical occurrences", () => {
    const { flow, a, b, sourceLayout, pages, plan } = fixture();
    const scene = createCanvasSceneModel([flow], plan);
    expect(getCanvasFlowLayout(scene.flows[0]!)).toBe(sourceLayout);
    expect(scene.targets[1]!.placements[0]!.layout).toBe(
      pages[1]!.fragmentLayout,
    );
    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, { x: 10, y: 21 })[0]
        ?.scenePoint,
    ).toEqual({ x: 10, y: 106.5 });
    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, { x: 110, y: 41 })[0]
        ?.scenePoint,
    ).toEqual({ x: 110, y: 101 });
    const hit = sourcePointForSceneTargetPoint(scene, "page-1", {
      x: 110,
      y: 1,
    });
    expect(hit?.sourcePoint).toEqual({ x: 110, y: 1 });
    expect(hit?.flowPoint).toEqual({ x: 110, y: 41 });
    expect(a.lines[1]!.y).toBe(20);
    expect(b.lines[1]!.y).toBe(40);
  });

  it("maps the caret's native overhang with its owning source line", () => {
    const { flow, b, plan } = fixture();
    const scene = createCanvasSceneModel([flow], plan);
    const occurrence = {
      blockKey: "b",
      line: b.lines[1]!,
      lineIndex: 1,
      sourceOffset: 1,
      paragraphOffset: 1,
      affinity: "downstream",
      rect: { x: 110, y: 39, width: 1, height: 31 },
    } as BlockCaretOccurrence;
    const visual = preferredVisualPlacementForSceneCaretOccurrence(
      scene,
      flow.id,
      occurrence,
      { targetId: "page-0" },
    );
    expect(visual?.address.targetId).toBe("page-1");
    expect(visual?.sourceRectToTargetBounds(occurrence.rect)).toEqual({
      x: 110,
      y: -1,
      width: 1,
      height: 31,
    });
  });

  it("rejects a logical source offset outside the proven fragment line", () => {
    const { flow, b, plan } = fixture();
    const scene = createCanvasSceneModel([flow], plan);
    const occurrence = {
      blockKey: "b",
      line: b.lines[1]!,
      lineIndex: 1,
      sourceOffset: 1,
      paragraphOffset: 1,
      affinity: "downstream",
      rect: { x: 110, y: 40, width: 1, height: 31 },
    } as BlockCaretOccurrence;
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        {},
        { key: "text-b", type: "text", offset: 0 },
      ),
    ).toBeNull();
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        {},
        { key: "text-b", type: "text", offset: 1 },
      )?.address.targetId,
    ).toBe("page-1");
  });

  it("resolves explicit node-boundary ownership without inventing a parent text source", () => {
    const { flow, b, plan } = fixture(true);
    const scene = createCanvasSceneModel([flow], plan);
    const occurrence = {
      blockKey: "b",
      line: b.lines[1]!,
      lineIndex: 1,
      sourceOffset: 2,
      paragraphOffset: 2,
      affinity: "upstream",
      rect: { x: 180, y: 40, width: 1, height: 31 },
    } as BlockCaretOccurrence;
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        {},
        { key: "owner-b", type: "node-boundary", edge: "after" },
      )?.address.targetId,
    ).toBe("page-1");
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        {},
        { key: "parent", type: "element", offset: 1 },
      ),
    ).toBeNull();
    expect(
      preferredVisualPlacementForSceneCaretOccurrence(
        scene,
        flow.id,
        occurrence,
        {},
        { key: "missing-owner", type: "node-boundary", edge: "after" },
      ),
    ).toBeNull();
  });

  it("resolves logical fragment ownership before mapping canonical source coordinates", () => {
    const { flow, plan } = fixture();
    const scene = createCanvasSceneModel([flow], plan);
    const sourcePoint = { x: 110, y: 41 };
    for (const offset of [1, 2]) {
      const visual = preferredVisualPlacementForSceneSourcePoint(
        scene,
        flow.id,
        sourcePoint,
        { targetId: "page-0" },
        { key: "text-b", type: "text", offset },
      );
      expect(visual?.address.targetId).toBe("page-1");
      expect(visual?.targetPoint).toEqual({ x: 110, y: 1 });
    }
    // Native geometry can overhang the structural seam. The half-open source
    // offset must still choose the continuation and preserve that overhang.
    const nativeOverhang = preferredVisualPlacementForSceneSourcePoint(
      scene,
      flow.id,
      { x: 110, y: 39 },
      { targetId: "page-0" },
      { key: "text-b", type: "text", offset: 1 },
    );
    expect(nativeOverhang?.address.targetId).toBe("page-1");
    expect(nativeOverhang?.targetPoint).toEqual({ x: 110, y: -1 });
  });

  it("rejects undeclared fragment logical keys and out-of-range offsets without geometry fallback", () => {
    const { flow, plan } = fixture();
    const scene = createCanvasSceneModel([flow], plan);
    for (const point of [
      { key: "missing", type: "text" as const, offset: 1 },
      { key: "text-b", type: "element" as const, offset: 1 },
      { key: "text-b", type: "text" as const, offset: -1 },
      { key: "text-b", type: "text" as const, offset: 3 },
    ]) {
      expect(
        preferredVisualPlacementForSceneSourcePoint(
          scene,
          flow.id,
          { x: 110, y: 41 },
          { targetId: "page-1" },
          point,
        ),
      ).toBeNull();
    }
  });

  it("does not add a second generic fragment candidate to an already-proven caret occurrence", () => {
    const { flow, b, plan } = fixture();
    const scene = createCanvasSceneModel([flow], plan);
    const occurrence = {
      blockKey: "b",
      line: b.lines[1]!,
      lineIndex: 1,
      sourceOffset: 1,
      paragraphOffset: 1,
      affinity: "downstream",
      rect: { x: 110, y: 40, width: 1, height: 31 },
    } as BlockCaretOccurrence;
    const candidates = visualPlacementsForSceneCaretOccurrence(
      scene,
      flow.id,
      occurrence,
      { key: "text-b", type: "text", offset: 1 },
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.address.targetId).toBe("page-1");
  });

  it("clips the retained complete paragraph resource to the accepted fragment", () => {
    const { b, pages } = fixture();
    const commands = compileParagraphRasterDisplayList({
      layout: pages[1]!.fragmentLayout,
      dpr: 1,
      zoom: 1,
    }).commands;
    const command = commands.find(
      (item) => item.resource === b.paragraphResource!.artifact,
    )!;
    expect(command.y).toBe(-31);
    expect(command.contentClip).toEqual({
      x: 100,
      y: 0,
      width: 80,
      height: 31,
    });
  });

  it("accepts actual parallel grid fragments through scene and paragraph paint", () => {
    const { flow, sourceLayout } = fixture();
    const first = fragmentGridBlock({
      block: sourceLayout.blocks[0]!,
      availableBlockSize: 31,
      fullBlockSize: 31,
    });
    expect(first.complete).toBe(false);
    expect(first.next).toBeDefined();
    const second = fragmentGridBlock({
      block: sourceLayout.blocks[0]!,
      availableBlockSize: 31,
      fullBlockSize: 31,
      continuation: first.next!,
    });
    expect(second.complete).toBe(true);
    const results = [first, second];
    const targets = results.map((result, index) => {
      const local = layout([result.block!], result.usedBlockSize);
      const artifact = createCanvasFlowFragmentArtifact({
        id: `actual-${index}`,
        flow,
        layout: local,
        occurrences: result.occurrences,
      });
      return {
        id: `actual-${index}`,
        rect: { x: 0, y: index * 100, width: 180, height: 31 },
        placements: [
          {
            id: "body",
            flowId: flow.id,
            fragmentId: artifact.id,
            fragment: artifact,
            sourceRect: { x: 0, y: 0, width: 180, height: 31 },
            rect: { x: 0, y: 0, width: 180, height: 31 },
          },
        ],
      };
    });
    const scene = createCanvasSceneModel([flow], {
      width: 180,
      height: 131,
      targets,
    });
    expect(
      visualPlacementsForSceneSourcePoint(scene, flow.id, { x: 110, y: 41 })[0]
        ?.scenePoint,
    ).toEqual({ x: 110, y: 101 });
    const paint = compileParagraphRasterDisplayList({
      layout: scene.targets[1]!.placements[0]!.layout,
      dpr: 1,
      zoom: 1,
    });
    expect(paint.commands).toHaveLength(2);
    expect(
      paint.commands.every((command) => command.contentClip !== undefined),
    ).toBe(true);
  });

  it("keeps page whitespace and exhausted cells bound to real source endpoints", () => {
    const { sourceLayout, a, b } = fixture();
    const shortBox = createBlockBoxGeometry(
      resolveCanvasBlockBoxStyle(),
      80,
      20,
    );
    const short = Object.freeze({
      ...a,
      text: "a",
      box: shortBox,
      intrinsic: Object.freeze({ ...a.intrinsic, text: "a", box: shortBox }),
      lines: Object.freeze([a.lines[0]!]),
    });
    const original = sourceLayout.blocks[0]!;
    const source = Object.freeze({
      ...original,
      grid: Object.freeze({
        ...original.grid!,
        cells: Object.freeze([
          Object.freeze({
            ...original.grid!.cells[0]!,
            blocks: Object.freeze([short]),
          }),
          original.grid!.cells[1]!,
        ]),
      }),
    });
    const first = fragmentGridBlock({
      block: source,
      availableBlockSize: 31,
      fullBlockSize: 31,
    });
    const firstLayout = layout([first.block!], first.usedBlockSize);
    const whitespace = hitTestLayout(firstLayout, 10, 30)!;
    expect(whitespace.block.key).toBe("a");
    expect(whitespace.offset).toBe(1);
    expect(whitespace.affinity).toBe("upstream");
    const second = fragmentGridBlock({
      block: source,
      availableBlockSize: 31,
      fullBlockSize: 31,
      continuation: first.next!,
    });
    const emptyCell = second.block!.grid!.cells[0]!;
    expect(emptyCell.blocks).toHaveLength(0);
    expect(emptyCell.fragmentBoundary?.block).toBe(short);
    const continuation = hitTestLayout(
      layout([second.block!], second.usedBlockSize),
      10,
      10,
    )!;
    expect(continuation.block).toBe(short);
    expect(continuation.offset).toBe(1);
    expect(continuation.gridPath[0]!.cell.source.key).toBe(
      emptyCell.source.key,
    );
    expect(b.lines[1]!.y).toBe(40);
  });

  it("owns the paragraph break marker only on the source's terminal fragment", () => {
    const { pages } = fixture();
    const first =
      pages[0]!.fragmentLayout.blocks[0]!.grid!.cells[0]!.blocks[0]!;
    const last = pages[1]!.fragmentLayout.blocks[0]!.grid!.cells[0]!.blocks[0]!;
    expect(canvasFragmentIncludesBlockEnd(first)).toBe(false);
    expect(canvasFragmentIncludesBlockEnd(last)).toBe(true);
  });

  it("rejects missing and repeated canonical source units", () => {
    const { flow, pages, plan } = fixture();
    const omitted = createCanvasFlowFragmentArtifact({
      id: "omitted",
      flow,
      layout: pages[1]!.fragmentLayout,
      occurrences: pages[1]!.occurrences.slice(0, 1),
    });
    const incomplete = {
      ...plan,
      targets: [
        plan.targets[0]!,
        {
          ...plan.targets[1]!,
          placements: [
            { ...plan.targets[1]!.placements[0]!, fragment: omitted },
          ],
        },
      ],
    };
    expect(() => createCanvasSceneModel([flow], incomplete)).toThrow(
      "does not cover source unit",
    );
    const duplicate = {
      ...plan,
      targets: [...plan.targets, { ...plan.targets[0]!, id: "duplicate" }],
    };
    expect(() => createCanvasSceneModel([flow], duplicate)).toThrow(
      "duplicates canonical source unit",
    );
  });

  it("rejects receipts tied to a previous source layout revision", () => {
    const { flow, sourceLayout, plan } = fixture();
    const revised = createCanvasFlowArtifact({
      id: flow.id,
      storyId: flow.storyId,
      source: flow.source,
      dependencies: flow.dependencies,
      layout: { ...sourceLayout },
      visualExtents: { bounds: { x: 0, y: 0, width: 180, height: 71 } },
    });
    expect(() => createCanvasSceneModel([revised], plan)).toThrow(
      "different flow revision",
    );
  });
});
