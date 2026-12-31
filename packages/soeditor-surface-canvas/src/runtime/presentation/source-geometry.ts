import {
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  type EditorState,
} from "lexical";
import {
  blockForKey,
  caretOccurrenceForOffset,
  findBlockInLayout,
  selectionHighlightRects,
  visualPlacementsForSceneCaretOccurrence,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  CanvasSelectionSegment,
  CanvasSceneModel,
  CanvasScenePlacement,
} from "@soeditor/render-kernel";
import type { CanvasSourceViewportRect } from "../../extension/inline-interaction.js";
import type { CanvasLogicalRangePoint } from "../../extension/canvas-transient-range-overlay.js";
import { readLogicalRangeOffsets } from "../selection/selection-reader.js";
import { resolveVisualGeometry } from "../selection/selection-views.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { intersectPresentationRects } from "./presentation-geometry.js";
import { resolveCanvasRangeViewportRects } from "./range-geometry.js";

/** Resolve source content through accepted logical points, never a temporary selection. */
export function resolveCanvasSourceViewportRects(
  presentation: CanvasPresentationFrame,
  host: HTMLElement,
  viewport: LayoutRect,
  nodeKey: string,
): readonly CanvasSourceViewportRect[] {
  const points = readNodeRange(presentation.editorState, nodeKey);
  if (points === null) return Object.freeze([]);
  const scene = presentation.presented;
  const byStory = new Map<string, readonly CanvasSelectionSegment[]>();
  for (const story of scene.stories) {
    const range = readLogicalRangeOffsets(
      presentation.editorState,
      story.layout.blocks,
      points.anchor,
      points.focus,
    );
    if (range === null || range.collapsed) continue;
    byStory.set(
      story.id,
      resolveVisualGeometry(story.layout.blocks, range).selection?.segments ??
        [],
    );
  }
  return resolveCanvasRangeViewportRects(
    presentation,
    host,
    viewport,
    (placement) => {
      const storyId = scene.storyIdByFlowId.get(placement.address.flowId);
      const segments =
        storyId === undefined ? [] : (byStory.get(storyId) ?? []);
      return sourceSegmentsForPlacement(scene, placement, segments);
    },
  );
}

export interface CanvasSceneSourceRect extends LayoutRect {
  readonly targetId: string;
  readonly placementId: string;
}

/**
 * Resolve unclipped scene-space rectangles for an arbitrary logical range
 * (collapsed caret or non-collapsed span) without viewport culling.
 */
export function resolveCanvasLogicalRangeSceneRects(
  presentation: CanvasPresentationFrame,
  anchor: CanvasLogicalRangePoint,
  focus: CanvasLogicalRangePoint,
): readonly CanvasSceneSourceRect[] {
  const scene = presentation.presented;
  const byStory = new Map<string, readonly CanvasSelectionSegment[]>();
  const collapsedRects: CanvasSceneSourceRect[] = [];

  for (const story of scene.stories) {
    const range = readLogicalRangeOffsets(
      presentation.editorState,
      story.layout.blocks,
      anchor,
      focus,
    );
    if (range === null) continue;
    if (range.collapsed) {
      const block = findBlockInLayout(story.layout, range.focus.blockKey);
      const flowId = scene.flowIdByBlockKey.get(range.focus.blockKey);
      if (block === undefined || flowId === undefined) continue;
      const occurrence = caretOccurrenceForOffset(
        block,
        range.focus.offset,
        "downstream",
        range.focus.formattingContext,
      );
      if (occurrence === null) continue;
      for (const visual of visualPlacementsForSceneCaretOccurrence(
        scene,
        flowId,
        occurrence,
      )) {
        const mapped = visual.sourceRectToTargetBounds(occurrence.rect);
        const clipped = intersectPresentationRects(
          mapped,
          visual.placement.visibleRect,
        );
        const local = clipped ?? mapped;
        collapsedRects.push(
          Object.freeze({
            x: local.x + visual.target.target.rect.x,
            y: local.y + visual.target.target.rect.y,
            width: Math.max(1, local.width),
            height: local.height,
            targetId: visual.address.targetId,
            placementId: visual.address.placementId,
          }),
        );
      }
      continue;
    }
    byStory.set(
      story.id,
      resolveVisualGeometry(story.layout.blocks, range).selection?.segments ??
        [],
    );
  }

  if (collapsedRects.length > 0) {
    return Object.freeze(collapsedRects);
  }

  const result: CanvasSceneSourceRect[] = [];
  for (const target of scene.targets) {
    for (const placement of target.placements) {
      const storyId = scene.storyIdByFlowId.get(placement.address.flowId);
      const rawSegments =
        storyId === undefined ? [] : (byStory.get(storyId) ?? []);
      for (const segment of sourceSegmentsForPlacement(
        scene,
        placement,
        rawSegments,
      )) {
        const block = blockForKey(placement.layout, segment.blockKey);
        if (block === undefined) continue;
        for (const source of selectionHighlightRects(
          block,
          segment.start,
          segment.end,
          segment.includesBlockBreak,
        )) {
          const local = intersectPresentationRects(
            placement.transform.sourceRectToTargetBounds(source),
            placement.visibleRect,
          );
          if (local === null) continue;
          result.push(
            Object.freeze({
              x: local.x + target.target.rect.x,
              y: local.y + target.target.rect.y,
              width: local.width,
              height: local.height,
              targetId: target.target.id,
              placementId: placement.address.placementId,
            }),
          );
        }
      }
    }
  }
  return Object.freeze(result);
}

/** Resolve unclipped scene-space rectangles for a Lexical node by key. */
export function resolveCanvasSourceNodeSceneRects(
  presentation: CanvasPresentationFrame,
  nodeKey: string,
): readonly CanvasSceneSourceRect[] {
  const points = readNodeRange(presentation.editorState, nodeKey);
  if (points === null) return Object.freeze([]);
  return resolveCanvasLogicalRangeSceneRects(
    presentation,
    points.anchor,
    points.focus,
  );
}

/** Resolve unclipped scene-space rectangles for the current Lexical selection. */
export function resolveCanvasCurrentSelectionSceneRects(
  presentation: CanvasPresentationFrame,
): readonly CanvasSceneSourceRect[] {
  if (presentation.gridSelection !== null) {
    return resolveCanvasSourceNodeSceneRects(
      presentation,
      presentation.gridSelection.gridKey,
    );
  }
  const points = presentation.editorState.read(() => {
    const selection = $getSelection();
    if ($isRangeSelection(selection)) {
      return {
        anchor: {
          key: selection.anchor.key,
          offset: selection.anchor.offset,
          type: selection.anchor.type,
        } as const,
        focus: {
          key: selection.focus.key,
          offset: selection.focus.offset,
          type: selection.focus.type,
        } as const,
      };
    }
    if ($isNodeSelection(selection)) {
      const first = selection.getNodes()[0];
      return first === undefined
        ? null
        : readNodeRange(presentation.editorState, first.getKey());
    }
    return null;
  });
  if (points === null) return Object.freeze([]);
  return resolveCanvasLogicalRangeSceneRects(
    presentation,
    points.anchor,
    points.focus,
  );
}

function readNodeRange(
  editorState: EditorState,
  nodeKey: string,
): {
  readonly anchor: CanvasLogicalRangePoint;
  readonly focus: CanvasLogicalRangePoint;
} | null {
  return editorState.read(() => {
    const node = $getNodeByKey(nodeKey);
    if (node === null || !node.isAttached()) return null;
    if ($isTextNode(node)) {
      return {
        anchor: { key: nodeKey, offset: 0, type: "text" },
        focus: {
          key: nodeKey,
          offset: node.getTextContentSize(),
          type: "text",
        },
      };
    }
    if ($isElementNode(node)) {
      return {
        anchor: { key: nodeKey, offset: 0, type: "element" },
        focus: {
          key: nodeKey,
          offset: node.getChildrenSize(),
          type: "element",
        },
      };
    }
    const parent = node.getParent();
    if (parent === null) return null;
    const index = node.getIndexWithinParent();
    return {
      anchor: { key: parent.getKey(), offset: index, type: "element" },
      focus: { key: parent.getKey(), offset: index + 1, type: "element" },
    };
  });
}

/** Every visual replica is observable; interactive selection preference is irrelevant. */
function sourceSegmentsForPlacement(
  scene: CanvasSceneModel,
  placement: CanvasScenePlacement,
  segments: readonly CanvasSelectionSegment[],
): readonly CanvasSelectionSegment[] {
  if (placement.placement.fragment === undefined) return segments;
  return segments.flatMap((segment) =>
    (scene.sourceOccurrencesByBlockKey.get(segment.blockKey) ?? [])
      .filter((occurrence) => occurrence.placement === placement)
      .flatMap((occurrence) => {
        const start = Math.max(segment.start, occurrence.startOffset);
        const end = Math.min(segment.end, occurrence.endOffset);
        if (end <= start) return [];
        return [
          {
            blockKey: segment.blockKey,
            start,
            end,
            includesBlockBreak:
              segment.includesBlockBreak === true &&
              occurrence.endOffset === occurrence.sourceBlock.text.length,
          },
        ];
      }),
  );
}
