import {
  getCanvasFlowLayout,
  blockForKey,
  caretOccurrenceForOffset,
  visualPlacementsForSceneCaretOccurrence,
} from "@soeditor/render-kernel";
import type { LayoutRect } from "@soeditor/render-kernel";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import { presentationRectsOverlap } from "./presentation-geometry.js";

export function resolveTransientRangePresentationCaret(
  presentation: CanvasPresentationFrame,
  point: { readonly blockKey: string; readonly offset: number },
  viewportRect: LayoutRect,
): LayoutRect | null {
  const flowId = presentation.formal.flowIdByBlockKey.get(point.blockKey);
  if (flowId === undefined) {
    return null;
  }
  const flow = presentation.presented.flowsById.get(flowId);
  const block =
    flow === undefined
      ? undefined
      : blockForKey(getCanvasFlowLayout(flow), point.blockKey);
  if (flow === undefined || block === undefined) {
    return null;
  }
  const occurrence = caretOccurrenceForOffset(
    block,
    point.offset,
    "downstream",
  );
  if (occurrence === null) {
    return null;
  }
  const caret = occurrence.rect;
  const visuals = visualPlacementsForSceneCaretOccurrence(
    presentation.presented,
    flow.id,
    occurrence,
  );
  return (
    visuals
      .map((visual) => {
        const visualCaret = visual.sourceRectToTargetBounds(caret);
        return Object.freeze({
          x: visual.target.target.rect.x + visualCaret.x,
          y: visual.target.target.rect.y + visualCaret.y,
          width: Math.max(1, visualCaret.width),
          height: visualCaret.height,
        });
      })
      .find((candidate) => presentationRectsOverlap(candidate, viewportRect)) ??
    null
  );
}
