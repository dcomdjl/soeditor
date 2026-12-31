import { createInlineOwnerOutlinePath } from "../../extension/owner-outline.js";
import type { LayoutRect } from "@soeditor/render-kernel";

export interface PresentedOwnerRect extends LayoutRect {
  readonly targetId: string;
  readonly placementId: string;
}

/** One contour for each physical occurrence; never bridge separate pages. */
export function ownerOutlinePaths(
  rects: readonly PresentedOwnerRect[],
  zoom: number,
  outset: number,
): readonly string[] {
  const occurrences = new Map<string, PresentedOwnerRect[]>();
  for (const rect of rects) {
    const key = JSON.stringify([rect.targetId, rect.placementId]);
    const current = occurrences.get(key);
    if (current === undefined) occurrences.set(key, [rect]);
    else current.push(rect);
  }
  return [...occurrences.values()].map((group) =>
    createInlineOwnerOutlinePath(
      group.map((rect) => ({
        left: rect.x * zoom,
        right: (rect.x + rect.width) * zoom,
        top: rect.y * zoom,
        bottom: (rect.y + rect.height) * zoom,
      })),
      outset,
    ),
  );
}
