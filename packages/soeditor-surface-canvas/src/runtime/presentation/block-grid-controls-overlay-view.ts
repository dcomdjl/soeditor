import { blockForKey } from "@soeditor/render-kernel";
import type {
  LayoutRect,
  BlockLayout,
  DocumentLayout,
  CanvasScenePlacement,
  CanvasScenePlacementAddress,
  CanvasSceneTarget,
} from "@soeditor/render-kernel";
import { deriveBlockGridControlsGeometry } from "../layout/block-grid-controls.js";
import type { BlockGridControlsFocusView } from "../selection/selection-types.js";
import type { BlockGridControlsDomOverlayView } from "./block-grid-controls-dom-overlay.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { intersectPresentationRects } from "./presentation-geometry.js";

const PRESENTATION_GEOMETRY_EPSILON = 0.001;

export function deriveBlockGridControlsDomOverlayView(
  presentation: CanvasPresentationFrame,
  viewportDocumentRect: LayoutRect,
  editorEditable: boolean,
  preferredAddress: Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId"
  > | null,
): BlockGridControlsDomOverlayView | null {
  const focus = presentation.gridControlsFocus;
  if (focus === null) {
    return null;
  }
  const flowId =
    presentation.presented.flowIdByBlockKey.get(focus.gridKey) ??
    presentation.formal.flowIdByBlockKey.get(focus.gridKey);
  if (flowId === undefined) {
    return null;
  }
  const placements = presentation.presented.placementsByFlowId.get(flowId);
  if (placements === undefined || placements.length === 0) {
    return null;
  }
  const candidates: Array<{
    readonly placement: CanvasScenePlacement;
    readonly sceneTarget: CanvasSceneTarget;
    readonly sourceContentClip: LayoutRect;
    readonly sourceChromeClip: LayoutRect;
    readonly layout: DocumentLayout;
    readonly block: BlockLayout;
    readonly preferred: boolean;
    readonly intersectsViewport: boolean;
    readonly sceneOrder: number;
  }> = [];
  for (const placement of placements) {
    const sceneTarget = presentation.presented.targetsById.get(
      placement.address.targetId,
    );
    if (sceneTarget === undefined) {
      continue;
    }
    const sourceClip = sourceClipForScenePlacement(placement);
    if (sourceClip === null) {
      continue;
    }
    const layout = placement.layout;
    const block = blockForKey(layout, focus.gridKey);
    const focusedCell = block?.grid?.cells.find(
      (cell) => cell.source.key === focus.cellKey,
    );
    // Horizontal scroll preserves logical focus. Keep controls on its visible
    // grid while row coverage still determines the owning page continuation.
    if (
      block === undefined ||
      focusedCell === undefined ||
      focusedCell.rect.y + focusedCell.rect.height <= sourceClip.y ||
      focusedCell.rect.y >= sourceClip.y + sourceClip.height ||
      intersectPresentationRects(
        {
          ...block.box.contentBox,
          width: block.grid!.width,
          height: block.grid!.height,
        },
        sourceClip,
      ) === null
    ) {
      continue;
    }
    const visibleSourceViewport = sourceViewportForScenePlacement(
      placement,
      sceneTarget.target.rect,
      viewportDocumentRect,
    );
    const sourceChromeClip = sourceChromeClipForScenePlacement(
      placement,
      sceneTarget.target.rect,
      viewportDocumentRect,
    );
    candidates.push({
      placement,
      sceneTarget,
      sourceContentClip: sourceContentClipForScenePlacement(
        sourceClip,
        visibleSourceViewport,
      ),
      sourceChromeClip,
      layout,
      block,
      preferred:
        preferredAddress !== null &&
        placement.address.targetId === preferredAddress.targetId &&
        placement.address.placementId === preferredAddress.placementId,
      intersectsViewport: visibleSourceViewport !== null,
      sceneOrder: candidates.length,
    });
  }
  const candidate = candidates.sort(
    (left, right) =>
      Number(right.preferred) - Number(left.preferred) ||
      Number(right.intersectsViewport) - Number(left.intersectsViewport) ||
      left.placement.order - right.placement.order ||
      left.sceneOrder - right.sceneOrder,
  )[0];
  if (candidate === undefined) {
    return null;
  }
  const {
    placement,
    sceneTarget,
    sourceContentClip,
    sourceChromeClip,
    layout,
    block,
  } = candidate;
  const editable = isBlockGridControlsEditable(layout, focus, editorEditable);
  const terminalPlacement = placementContainsBlockGridEnd(placement, block);
  const geometry = deriveBlockGridControlsGeometry(block, focus, {
    contentClipRect: sourceContentClip,
    chromeClipRect: sourceChromeClip,
    editable,
    appendAxes: editable
      ? terminalPlacement
        ? ["column", "row"]
        : ["column"]
      : [],
  });
  const grid = block.grid;
  if (geometry === null || grid === undefined) {
    return null;
  }
  const toDocumentRect = (sourceRect: LayoutRect): LayoutRect => {
    const targetRect = placement.transform.sourceRectToTargetBounds(sourceRect);
    return Object.freeze({
      x: sceneTarget.target.rect.x + targetRect.x,
      y: sceneTarget.target.rect.y + targetRect.y,
      width: targetRect.width,
      height: targetRect.height,
    });
  };
  const chromeDocumentRect =
    intersectPresentationRects(sceneTarget.target.rect, viewportDocumentRect) ??
    sceneTarget.target.rect;
  const appendButtons = geometry.appendButtons.flatMap((button) => {
    const rect = toDocumentRect(button.rect);
    return containsPresentationRect(chromeDocumentRect, rect)
      ? [Object.freeze({ axis: button.axis, rect })]
      : [];
  });
  return Object.freeze({
    authority: presentation,
    editorState: presentation.editorState,
    gridKey: geometry.gridKey,
    config: geometry.config,
    editable,
    zoom: presentation.geometry.zoom,
    trackCounts: Object.freeze({
      column: Math.max(0, grid.columnOffsets.length - 1),
      row: Math.max(0, grid.rowOffsets.length - 1),
    }),
    columnRail: toDocumentRect(geometry.columnRail),
    rowRail: toDocumentRect(geometry.rowRail),
    segments: Object.freeze(
      geometry.segments.map((segment) =>
        Object.freeze({
          axis: segment.axis,
          index: segment.index,
          cellKey: segment.cellKey,
          rect: toDocumentRect(segment.rect),
          active: segment.active,
        }),
      ),
    ),
    appendButtons: Object.freeze(appendButtons),
  });
}

function isBlockGridControlsEditable(
  layout: DocumentLayout,
  focus: BlockGridControlsFocusView | null,
  editorEditable: boolean,
): boolean {
  if (!editorEditable || focus === null) {
    return false;
  }
  const block = blockForKey(layout, focus.gridKey);
  if (block?.grid?.controls === undefined) {
    return false;
  }
  const readonlyKeys = new Set(layout.readonlyNodeKeys ?? []);
  return (
    !readonlyKeys.has(block.key) &&
    !(block.containerPath ?? []).some((item) => readonlyKeys.has(item.key))
  );
}

function sourceClipForScenePlacement(
  placement: CanvasScenePlacement,
): LayoutRect | null {
  return intersectPresentationRects(
    placement.transform.targetRectToSourceBounds(placement.visibleRect),
    placement.placement.sourceRect,
  );
}

function placementContainsBlockGridEnd(
  placement: CanvasScenePlacement,
  block: BlockLayout,
): boolean {
  const grid = block.grid;
  if (
    grid === undefined ||
    (placement.placement.fragment !== undefined &&
      block.box.fragmentPaint?.blockEnd !== "source")
  ) {
    return false;
  }
  const first = grid.cells[0];
  const gridStart =
    first === undefined
      ? block.box.marginBox.y
      : first.rect.y - (grid.rowOffsets[first.source.row] ?? 0);
  const gridEnd = gridStart + grid.height;
  const visibleSourceCoverage = sourceClipForScenePlacement(placement);
  if (visibleSourceCoverage === null) {
    return false;
  }
  const placementEnd = visibleSourceCoverage.y + visibleSourceCoverage.height;
  const coverageStart = Math.max(visibleSourceCoverage.y, gridStart);
  const startsAtRowSeam = grid.rowOffsets.some(
    (offset) =>
      Math.abs(gridStart + offset - coverageStart) <=
      PRESENTATION_GEOMETRY_EPSILON,
  );
  return (
    startsAtRowSeam && placementEnd >= gridEnd - PRESENTATION_GEOMETRY_EPSILON
  );
}

function sourceViewportForScenePlacement(
  placement: CanvasScenePlacement,
  targetDocumentRect: LayoutRect,
  viewportDocumentRect: LayoutRect,
): LayoutRect | null {
  const visibleDocumentRect = intersectPresentationRects(
    targetDocumentRect,
    viewportDocumentRect,
  );
  if (visibleDocumentRect === null) {
    return null;
  }
  const targetLocalRect = Object.freeze({
    x: visibleDocumentRect.x - targetDocumentRect.x,
    y: visibleDocumentRect.y - targetDocumentRect.y,
    width: visibleDocumentRect.width,
    height: visibleDocumentRect.height,
  });
  const visibleTargetLocalRect = intersectPresentationRects(
    targetLocalRect,
    placement.visibleRect,
  );
  if (visibleTargetLocalRect === null) {
    return null;
  }
  return intersectPresentationRects(
    placement.transform.targetRectToSourceBounds(visibleTargetLocalRect),
    placement.placement.sourceRect,
  );
}

function sourceContentClipForScenePlacement(
  placementSourceClip: LayoutRect,
  visibleSourceViewport: LayoutRect | null,
): LayoutRect {
  if (visibleSourceViewport === null) {
    return placementSourceClip;
  }
  const endY = Math.min(
    placementSourceClip.y + placementSourceClip.height,
    visibleSourceViewport.y + visibleSourceViewport.height,
  );
  return endY > placementSourceClip.y
    ? Object.freeze({
        x: placementSourceClip.x,
        y: placementSourceClip.y,
        width: placementSourceClip.width,
        height: endY - placementSourceClip.y,
      })
    : placementSourceClip;
}

/**
 * Transient controls may use the visible target around a placed source slice
 * (for example a page margin), but that area must never become source
 * coverage. Keeping this mapping separate from sourceViewportForScenePlacement
 * prevents pagination from pushing chrome into the first visible grid row.
 */
function sourceChromeClipForScenePlacement(
  placement: CanvasScenePlacement,
  targetDocumentRect: LayoutRect,
  viewportDocumentRect: LayoutRect,
): LayoutRect {
  const chromeDocumentRect =
    intersectPresentationRects(targetDocumentRect, viewportDocumentRect) ??
    targetDocumentRect;
  return placement.transform.targetRectToSourceBounds(
    Object.freeze({
      x: chromeDocumentRect.x - targetDocumentRect.x,
      y: chromeDocumentRect.y - targetDocumentRect.y,
      width: chromeDocumentRect.width,
      height: chromeDocumentRect.height,
    }),
  );
}

function containsPresentationRect(
  outer: LayoutRect,
  inner: LayoutRect,
): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
