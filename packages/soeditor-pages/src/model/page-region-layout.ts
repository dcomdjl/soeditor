import type { PageFormat } from "./page-format.js";

export interface PageRegionLayout {
  readonly bodyTop: number;
  readonly bodyBottom: number;
  readonly bodyHeight: number;
  readonly headerRegionHeight: number;
  readonly footerRegionHeight: number;
}

/** Margins are minimum reserves. Auxiliary content consumes body capacity. */
export function resolvePageRegionLayout(
  format: PageFormat,
  content: Readonly<{ headerHeight: number; footerHeight: number }>,
  minimumBodyHeight: number,
): PageRegionLayout {
  if (
    ![content.headerHeight, content.footerHeight, minimumBodyHeight].every(
      (value) => Number.isFinite(value) && value >= 0,
    )
  )
    throw new RangeError("Page region heights must be finite and non-negative");
  const { size, margins, headerDistance, footerDistance } = format;
  const baselineBody = size.height - margins.top - margins.bottom;
  const headerGrowth = Math.max(
    0,
    headerDistance + content.headerHeight - margins.top,
  );
  const footerGrowth = Math.max(
    0,
    footerDistance + content.footerHeight - margins.bottom,
  );
  const growth = headerGrowth + footerGrowth;
  const availableGrowth = Math.max(
    0,
    baselineBody - Math.min(minimumBodyHeight, baselineBody),
  );
  // Over-capacity auxiliary stories share the remaining growth budget. Their
  // clipped extents are reported by Pages diagnostics; no source is discarded.
  const fraction = growth === 0 ? 1 : Math.min(1, availableGrowth / growth);
  const bodyTop = margins.top + headerGrowth * fraction;
  const bodyBottom = size.height - margins.bottom - footerGrowth * fraction;
  return Object.freeze({
    bodyTop,
    bodyBottom,
    bodyHeight: bodyBottom - bodyTop,
    headerRegionHeight: bodyTop - headerDistance,
    footerRegionHeight: size.height - bodyBottom - footerDistance,
  });
}
