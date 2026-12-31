import {
  normalizeCanvasColorToken,
  type CanvasVisualFragmentPlacement,
  type CanvasVisualTarget,
} from "@soeditor/surface-canvas/extension";

import type { PageRegionLayout } from "../model/page-region-layout.js";
import type { PageFormat } from "../model/page-format.js";
import { createPageCropMarks } from "../presentation/crop-marks.js";
import type { PagesVisualTheme } from "../presentation/visual-theme.js";

/**
 * Page-shell owner. It knows only the physical target rectangle and Pages
 * chrome recipe; story/source placement remains owned by story-placement.ts.
 */
export function createPageTarget(input: {
  readonly id: string;
  readonly ariaLabel: string;
  readonly viewportWidth: number;
  readonly surfaceEdgeGap: number;
  readonly surfaceY: number;
  readonly width: number;
  readonly height: number;
  readonly placements: readonly CanvasVisualFragmentPlacement[];
  readonly appearance: NonNullable<CanvasVisualTarget["appearance"]>;
}): CanvasVisualTarget {
  return Object.freeze({
    id: input.id,
    kind: "page",
    ariaLabel: input.ariaLabel,
    rect: Object.freeze({
      x: pageInlineOrigin(
        input.viewportWidth,
        input.surfaceEdgeGap,
        input.width,
      ),
      y: input.surfaceY,
      width: input.width,
      height: input.height,
    }),
    placements: input.placements,
    appearance: input.appearance,
  });
}

/** A section shares one immutable paper recipe across all its physical pages. */
export function createPageAppearance(
  format: PageFormat,
  visualTheme: PagesVisualTheme,
  layout?: Pick<PageRegionLayout, "bodyTop" | "bodyBottom">,
): NonNullable<CanvasVisualTarget["appearance"]> {
  const background =
    format.pageColor !== null && format.pageColor !== undefined
      ? normalizeCanvasColorToken(format.pageColor)
      : visualTheme.pageSurface;
  return Object.freeze({
    background,
    ...(visualTheme.cropMarks == null
      ? {}
      : {
          decorations: createPageCropMarks(
            format,
            visualTheme.cropMarks,
            layout,
          ),
        }),
    boxShadows:
      visualTheme.pageShadow === null
        ? Object.freeze([])
        : Object.freeze([visualTheme.pageShadow]),
    ...(visualTheme.pageBorder === null
      ? {}
      : { border: visualTheme.pageBorder }),
  });
}

function pageInlineOrigin(
  viewportWidth: number,
  surfaceEdgeGap: number,
  pageWidth: number,
): number {
  return (
    surfaceEdgeGap +
    Math.max(0, (viewportWidth - surfaceEdgeGap * 2 - pageWidth) / 2)
  );
}
