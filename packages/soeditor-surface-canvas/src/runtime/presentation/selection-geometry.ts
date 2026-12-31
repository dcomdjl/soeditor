import { canvasScenePlacementAddressKey } from "@soeditor/render-kernel";
import type { LayoutRect } from "@soeditor/render-kernel";
import type { CanvasSelectionViewportRect } from "../../extension/inline-interaction.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { resolveCanvasRangeViewportRects } from "./range-geometry.js";
import {
  scenePlacementsForSelectionPaint,
  selectionPaintPlacementAddressKeys,
  selectionSegmentsForScenePlacement,
} from "./target-paint.js";

/** Use exactly the same source occurrences and native line boxes as selection paint. */
export function resolveCanvasSelectionViewportRects(
  presentation: CanvasPresentationFrame,
  host: HTMLElement,
  viewport: LayoutRect,
): readonly CanvasSelectionViewportRect[] {
  const scene = presentation.presented;
  const allowed = selectionPaintPlacementAddressKeys(
    scenePlacementsForSelectionPaint(scene),
    presentation.selectionAddress,
  );
  return resolveCanvasRangeViewportRects(
    presentation,
    host,
    viewport,
    (placement) => {
      if (!allowed.has(canvasScenePlacementAddressKey(placement.address)))
        return [];
      return selectionSegmentsForScenePlacement(
        scene,
        placement,
        presentation.selectionSegments,
        presentation.selectionAddress,
      );
    },
  );
}
