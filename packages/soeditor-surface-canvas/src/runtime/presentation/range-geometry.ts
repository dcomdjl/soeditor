import { blockForKey, selectionHighlightRects } from "@soeditor/render-kernel";
import type {
  LayoutRect,
  CanvasSelectionSegment,
  CanvasScenePlacement,
} from "@soeditor/render-kernel";
import type { CanvasSelectionViewportRect } from "../../extension/inline-interaction.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { intersectPresentationRects } from "./presentation-geometry.js";

/** Native range geometry shares selection paint's transforms and clipping. */
export function resolveCanvasRangeViewportRects(
  presentation: CanvasPresentationFrame,
  host: HTMLElement,
  viewport: LayoutRect,
  segmentsForPlacement: (
    placement: CanvasScenePlacement,
  ) => readonly CanvasSelectionSegment[],
): readonly CanvasSelectionViewportRect[] {
  const bounds = host.getBoundingClientRect();
  const zoom = presentation.geometry.zoom;
  const result: CanvasSelectionViewportRect[] = [];
  for (const target of presentation.presented.targets) {
    for (const placement of target.placements) {
      for (const segment of segmentsForPlacement(placement)) {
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
          const visible = intersectPresentationRects(
            {
              ...local,
              x: local.x + target.target.rect.x,
              y: local.y + target.target.rect.y,
            },
            viewport,
          );
          if (visible === null) continue;
          result.push(
            Object.freeze({
              x:
                bounds.x + host.clientLeft + visible.x * zoom - host.scrollLeft,
              y: bounds.y + host.clientTop + visible.y * zoom - host.scrollTop,
              width: visible.width * zoom,
              height: visible.height * zoom,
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
