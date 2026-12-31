import type { CanvasTargetDecoration } from "@soeditor/surface-canvas/extension";

import type { PageRegionLayout } from "../model/page-region-layout.js";
import type { PageFormat } from "../model/page-format.js";

/** Editing guides, in unscaled logical CSS pixels. Null disables the guides. */
export interface PagesCropMarksStyle {
  readonly color: string;
  readonly width: number;
  readonly length: number;
}

/** Both surfaces consume these page-local rectangles; no content measurement. */
export function createPageCropMarks(
  format: PageFormat,
  style: PagesCropMarksStyle | null | undefined,
  layout?: Pick<PageRegionLayout, "bodyTop" | "bodyBottom">,
): readonly CanvasTargetDecoration[] {
  if (style == null) return Object.freeze([]);
  const { size, margins } = format;
  const rectangles: CanvasTargetDecoration[] = [];
  for (const [x, horizontal] of [
    [margins.left, -1],
    [size.width - margins.right, 1],
  ] as const) {
    for (const [y, vertical] of [
      [layout?.bodyTop ?? margins.top, -1],
      [layout?.bodyBottom ?? size.height - margins.bottom, 1],
    ] as const) {
      // Arms extend into the margins, away from the body. Clip at the paper
      // edge so zero/narrow margins never create scroll or paint overflow.
      add(
        x + (horizontal < 0 ? -style.length : 0),
        y - style.width / 2,
        style.length,
        style.width,
      );
      add(
        x - style.width / 2,
        y + (vertical < 0 ? -style.length : 0),
        style.width,
        style.length,
      );
    }
  }
  return Object.freeze(rectangles);

  function add(x: number, y: number, width: number, height: number): void {
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const right = Math.min(size.width, x + width);
    const bottom = Math.min(size.height, y + height);
    if (right > left && bottom > top) {
      rectangles.push(
        Object.freeze({
          color: style!.color,
          rect: Object.freeze({
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
          }),
        }),
      );
    }
  }
}
