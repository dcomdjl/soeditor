import { type LayoutRect, GEOMETRY_EPSILON } from "../shared/geometry.js";

import type { FragmentedBoxPaintSlice } from "./types.js";

export interface FragmentedBoxCutEdgePolicy {
  readonly blockStart: "paint" | "suppress";
  readonly blockEnd: "paint" | "suppress";
}

const DEFAULT_CUT_EDGE_POLICY: FragmentedBoxCutEdgePolicy = Object.freeze({
  blockStart: "suppress",
  blockEnd: "suppress",
});

/**
 * Materialize paint ownership for a source box intersected by a fragment.
 *
 * The original source rect remains the only background/radius/shadow owner.
 * `fragmentRect` is a mandatory paint/overflow clip, never a new box with
 * duplicated padding or rounded corners. Only explicit cut-edge policy may
 * add a synthetic block-start/block-end edge.
 */
export function createFragmentedBoxPaintSlice(
  sourceRect: LayoutRect,
  sourceContentRect: LayoutRect,
  fragmentRange: LayoutRect,
  cutEdgePolicy: FragmentedBoxCutEdgePolicy = DEFAULT_CUT_EDGE_POLICY,
): FragmentedBoxPaintSlice | undefined {
  const top = Math.max(sourceRect.y, fragmentRange.y);
  const bottom = Math.min(
    sourceRect.y + sourceRect.height,
    fragmentRange.y + fragmentRange.height,
  );
  if (bottom <= top + GEOMETRY_EPSILON) {
    return undefined;
  }
  const cutsStart = top > sourceRect.y + GEOMETRY_EPSILON;
  const cutsEnd = bottom < sourceRect.y + sourceRect.height - GEOMETRY_EPSILON;
  if (!cutsStart && !cutsEnd) {
    return undefined;
  }
  const fragmentRect = Object.freeze({
    x: sourceRect.x,
    y: top,
    width: sourceRect.width,
    height: bottom - top,
  });
  const contentTop = Math.max(sourceContentRect.y, top);
  const contentBottom = Math.min(
    sourceContentRect.y + sourceContentRect.height,
    bottom,
  );
  return Object.freeze({
    sourceRect: Object.freeze({ ...sourceRect }),
    fragmentRect,
    clipRect: Object.freeze({ ...fragmentRange }),
    contentRect: Object.freeze({
      x: sourceContentRect.x,
      y: contentTop,
      width: sourceContentRect.width,
      height: Math.max(0, contentBottom - contentTop),
    }),
    blockStart: cutsStart ? cutEdgePolicy.blockStart : "source",
    blockEnd: cutsEnd ? cutEdgePolicy.blockEnd : "source",
  });
}
