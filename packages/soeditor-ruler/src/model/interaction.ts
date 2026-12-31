import {
  pageColumnWidth,
  type PageColumns,
  type PageFormat,
  type PageStoryKind,
} from "@soeditor/pages";

import type { RulerBlockFormat } from "./block-format.js";
import {
  clampHorizontalPageMargins,
  clampPageHeaderFooterDistances,
  clampRulerBlockFormat,
  clampVerticalPageMargins,
  minimumRulerPageContentWidth,
  rulerUnitsToCssPixels,
  snapRulerCssPixels,
  type RulerGeometryConfig,
  type RulerPageRegionHeights,
  type RulerUnit,
} from "./geometry.js";

export type RulerHorizontalHandle =
  | "page-margin-left"
  | "page-margin-right"
  | "paragraph-start"
  | "paragraph-first-line"
  | "paragraph-end";

export type RulerVerticalHandle =
  | "page-margin-top"
  | "page-margin-bottom"
  | "header-distance"
  | "footer-distance";

export type RulerHandle = RulerHorizontalHandle | RulerVerticalHandle;

export interface RulerHandleRange {
  readonly minimum: number;
  readonly maximum: number;
}

export interface RulerHorizontalValues extends RulerBlockFormat {
  readonly pageMarginLeft: number;
  readonly pageMarginRight: number;
  /** Snapshot-derived story width cap; defaults to the whole page content. */
  readonly contentWidth?: number;
  /** Pages-owned body-column policy used when adjusting page margins. */
  readonly pageColumns?: PageColumns;
  /** Active story; mixed selections conservatively use body-column capacity. */
  readonly pageRegion?: PageStoryKind | "mixed";
}

export interface RulerVerticalValues {
  readonly pageMarginTop: number;
  readonly pageMarginBottom: number;
  readonly headerDistance: number;
  readonly footerDistance: number;
  /** Accepted content heights; omitted when no Surface layout is available. */
  readonly headerHeight?: number;
  readonly footerHeight?: number;
}

export function isRulerHorizontalHandle(
  handle: RulerHandle,
): handle is RulerHorizontalHandle {
  return (
    handle === "page-margin-left" ||
    handle === "page-margin-right" ||
    handle === "paragraph-start" ||
    handle === "paragraph-first-line" ||
    handle === "paragraph-end"
  );
}

export function rulerKeyboardStep(unit: RulerUnit, fine = false): number {
  const amount = fine
    ? unit === "point"
      ? 1
      : 0.05
    : unit === "centimeter"
      ? 0.25
      : unit === "inch"
        ? 0.125
        : 6;
  return rulerUnitsToCssPixels(amount, unit);
}

export function pointerDeltaToRulerDelta(
  pointerDelta: number,
  trackLength: number,
  documentLength: number,
): number {
  if (
    !Number.isFinite(pointerDelta) ||
    !Number.isFinite(trackLength) ||
    trackLength <= 0 ||
    !Number.isFinite(documentLength) ||
    documentLength <= 0
  ) {
    return 0;
  }
  return (pointerDelta / trackLength) * documentLength;
}

export function moveRulerHorizontalHandle(
  handle: RulerHorizontalHandle,
  physicalDelta: number,
  current: RulerHorizontalValues,
  format: PageFormat,
  direction: "ltr" | "rtl",
  geometry: Pick<RulerGeometryConfig, "minimumTextWidth">,
  unit: RulerUnit,
  fine = false,
): RulerHorizontalValues {
  if (handle === "page-margin-left" || handle === "page-margin-right") {
    const requested =
      handle === "page-margin-left"
        ? snapRulerCssPixels(current.pageMarginLeft + physicalDelta, unit, fine)
        : snapRulerCssPixels(
            current.pageMarginRight - physicalDelta,
            unit,
            fine,
          );
    const margins = clampHorizontalPageMargins(
      format,
      {
        left:
          handle === "page-margin-left" ? requested : current.pageMarginLeft,
        right:
          handle === "page-margin-right" ? requested : current.pageMarginRight,
      },
      geometry.minimumTextWidth,
      handle === "page-margin-left" ? "left" : "right",
      current.pageColumns,
    );
    return Object.freeze({
      ...current,
      pageMarginLeft: margins.left,
      pageMarginRight: margins.right,
    });
  }

  const semanticDelta = direction === "rtl" ? -physicalDelta : physicalDelta;
  const contentWidth = getRulerHorizontalContentWidth(current, format);
  if (handle === "paragraph-first-line") {
    // Snap the visual first-line position relative to content start so the
    // handle aligns cleanly with ruler ticks even if startIndent is off-grid.
    const rawFirstLinePosition =
      current.startIndent + current.firstLineIndent + semanticDelta;
    const snappedPosition = snapRulerCssPixels(
      rawFirstLinePosition,
      unit,
      fine,
    );
    const firstLineIndent = snappedPosition - current.startIndent;
    const next = clampRulerBlockFormat(
      { ...current, firstLineIndent },
      contentWidth,
      geometry.minimumTextWidth,
      "firstLineIndent",
    );
    return Object.freeze({ ...current, ...next });
  }

  const field = handle === "paragraph-start" ? "startIndent" : "endIndent";
  const fieldDelta =
    handle === "paragraph-start" ? semanticDelta : -semanticDelta;
  const requested = snapRulerCssPixels(current[field] + fieldDelta, unit, fine);
  const next = clampRulerBlockFormat(
    { ...current, [field]: requested },
    contentWidth,
    geometry.minimumTextWidth,
    field,
  );
  return Object.freeze({ ...current, ...next });
}

export function getRulerHorizontalContentWidth(
  current: RulerHorizontalValues,
  format: PageFormat,
): number {
  const pageContentWidth =
    format.size.width - current.pageMarginLeft - current.pageMarginRight;
  const storyWidth =
    current.pageColumns !== undefined &&
    (current.pageRegion === "body" || current.pageRegion === "mixed")
      ? pageColumnWidth(
          {
            ...format,
            margins: {
              ...format.margins,
              left: current.pageMarginLeft,
              right: current.pageMarginRight,
            },
          },
          current.pageColumns,
        )
      : pageContentWidth;
  return Math.min(current.contentWidth ?? storyWidth, storyWidth);
}

export function getRulerHorizontalHandleRange(
  handle: RulerHorizontalHandle,
  values: RulerHorizontalValues,
  format: PageFormat,
  geometry: Pick<RulerGeometryConfig, "minimumTextWidth">,
): RulerHandleRange {
  if (handle === "page-margin-left" || handle === "page-margin-right") {
    const minimumPageContent = minimumRulerPageContentWidth(
      geometry.minimumTextWidth,
      values.pageColumns,
    );
    const opposite =
      handle === "page-margin-left"
        ? values.pageMarginRight
        : values.pageMarginLeft;
    return Object.freeze({
      minimum: 0,
      maximum: Math.max(0, format.size.width - opposite - minimumPageContent),
    });
  }

  const contentWidth = getRulerHorizontalContentWidth(values, format);
  try {
    if (handle === "paragraph-start") {
      const minimum = clampRulerBlockFormat(
        { ...values, startIndent: 0 },
        contentWidth,
        geometry.minimumTextWidth,
        "startIndent",
      ).startIndent;
      const maximum = clampRulerBlockFormat(
        { ...values, startIndent: 20_000 },
        contentWidth,
        geometry.minimumTextWidth,
        "startIndent",
      ).startIndent;
      return Object.freeze({ minimum, maximum });
    }
    if (handle === "paragraph-first-line") {
      // Visual first-line position relative to content start (0..availableStart)
      const minFormat = clampRulerBlockFormat(
        { ...values, firstLineIndent: -20_000 },
        contentWidth,
        geometry.minimumTextWidth,
        "firstLineIndent",
      );
      const maxFormat = clampRulerBlockFormat(
        { ...values, firstLineIndent: 20_000 },
        contentWidth,
        geometry.minimumTextWidth,
        "firstLineIndent",
      );
      return Object.freeze({
        minimum: minFormat.startIndent + minFormat.firstLineIndent,
        maximum: maxFormat.startIndent + maxFormat.firstLineIndent,
      });
    }
    const maximum = clampRulerBlockFormat(
      { ...values, endIndent: 20_000 },
      contentWidth,
      geometry.minimumTextWidth,
      "endIndent",
    ).endIndent;
    return Object.freeze({ minimum: 0, maximum });
  } catch {
    const fallback =
      handle === "paragraph-start"
        ? values.startIndent
        : handle === "paragraph-first-line"
          ? values.startIndent + values.firstLineIndent
          : values.endIndent;
    return Object.freeze({ minimum: fallback, maximum: fallback });
  }
}

export function moveRulerVerticalHandle(
  handle: RulerVerticalHandle,
  physicalDelta: number,
  current: RulerVerticalValues,
  format: PageFormat,
  geometry: Pick<RulerGeometryConfig, "minimumTextHeight">,
  unit: RulerUnit,
  fine = false,
): RulerVerticalValues {
  if (handle === "page-margin-top" || handle === "page-margin-bottom") {
    const regionHeights = verticalRegionHeights(current);
    const requested =
      handle === "page-margin-top"
        ? snapRulerCssPixels(current.pageMarginTop + physicalDelta, unit, fine)
        : snapRulerCssPixels(
            current.pageMarginBottom - physicalDelta,
            unit,
            fine,
          );
    const margins = clampVerticalPageMargins(
      format,
      {
        top: handle === "page-margin-top" ? requested : current.pageMarginTop,
        bottom:
          handle === "page-margin-bottom"
            ? requested
            : current.pageMarginBottom,
      },
      geometry.minimumTextHeight,
      handle === "page-margin-top" ? "top" : "bottom",
      {
        top: current.headerDistance + regionHeights.header,
        bottom: current.footerDistance + regionHeights.footer,
      },
    );
    return Object.freeze({
      ...current,
      pageMarginTop: margins.top,
      pageMarginBottom: margins.bottom,
    });
  }

  const requested =
    handle === "header-distance"
      ? {
          headerDistance: snapRulerCssPixels(
            current.headerDistance + physicalDelta,
            unit,
            fine,
          ),
          footerDistance: current.footerDistance,
        }
      : {
          headerDistance: current.headerDistance,
          footerDistance: snapRulerCssPixels(
            current.footerDistance - physicalDelta,
            unit,
            fine,
          ),
        };
  const distances = clampPageHeaderFooterDistances(
    {
      ...format,
      margins: {
        ...format.margins,
        top: current.pageMarginTop,
        bottom: current.pageMarginBottom,
      },
    },
    requested,
    verticalRegionHeights(current),
  );
  return Object.freeze({ ...current, ...distances });
}

export function getRulerVerticalHandleRange(
  handle: RulerVerticalHandle,
  values: RulerVerticalValues,
  format: PageFormat,
  geometry: Pick<RulerGeometryConfig, "minimumTextHeight">,
): RulerHandleRange {
  switch (handle) {
    case "page-margin-top": {
      const minimum = values.headerDistance + (values.headerHeight ?? 0);
      const maximum = Math.max(
        minimum,
        format.size.height -
          values.pageMarginBottom -
          geometry.minimumTextHeight,
      );
      return Object.freeze({ minimum, maximum });
    }
    case "page-margin-bottom": {
      const minimum = values.footerDistance + (values.footerHeight ?? 0);
      const maximum = Math.max(
        minimum,
        format.size.height - values.pageMarginTop - geometry.minimumTextHeight,
      );
      return Object.freeze({ minimum, maximum });
    }
    case "header-distance":
      return Object.freeze({
        minimum: 0,
        maximum: Math.max(0, values.pageMarginTop - (values.headerHeight ?? 0)),
      });
    case "footer-distance":
      return Object.freeze({
        minimum: 0,
        maximum: Math.max(
          0,
          values.pageMarginBottom - (values.footerHeight ?? 0),
        ),
      });
  }
}

function verticalRegionHeights(
  current: RulerVerticalValues,
): RulerPageRegionHeights {
  return Object.freeze({
    header: nonNegativeHeight(current.headerHeight, "headerHeight"),
    footer: nonNegativeHeight(current.footerHeight, "footerHeight"),
  });
}

function nonNegativeHeight(value: number | undefined, name: string): number {
  if (value === undefined) {
    return 0;
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be non-negative and finite`);
  }
  return value;
}
