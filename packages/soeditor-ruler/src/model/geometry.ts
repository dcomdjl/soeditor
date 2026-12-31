import {
  pageColumnWidth,
  type PageColumns,
  type PageFormat,
  type PageMargins,
  type PageStoryKind,
} from "@soeditor/pages";

import type { RulerBlockFormat } from "./block-format.js";

export type RulerUnit = "centimeter" | "inch" | "point";

export type RulerTickLevel = "major" | "half" | "minor";

export interface RulerTick {
  readonly offset: number;
  readonly level: RulerTickLevel;
  readonly major: boolean;
  readonly label: string | null;
}

export type RulerVerticalRegion = "top" | "body" | "bottom";

/**
 * A page-local vertical tick. `offset` is the physical offset from the page
 * top; `localOffset` is the distance from the owning region's seam.
 */
export interface RulerVerticalRegionTick extends RulerTick {
  readonly region: RulerVerticalRegion;
  readonly localOffset: number;
}

export type RulerTrackSegmentKind =
  "margin-start" | "margin-end" | "column" | "gutter";

export interface RulerTrackSegment {
  readonly kind: RulerTrackSegmentKind;
  readonly start: number;
  readonly end: number;
  readonly width: number;
  readonly columnIndex?: number;
}

export interface RulerGeometryConfig {
  readonly minimumTextWidth: number;
  readonly minimumTextHeight: number;
}

/** Accepted page-region content extents in unzoomed CSS pixels. */
export interface RulerPageRegionHeights {
  readonly bodyTop?: number;
  readonly bodyBottom?: number;
  readonly header: number;
  readonly footer: number;
}

export const DEFAULT_RULER_GEOMETRY_CONFIG: RulerGeometryConfig = Object.freeze(
  {
    minimumTextWidth: 48,
    minimumTextHeight: 48,
  },
);

const CSS_PIXELS_PER_INCH = 96;
const CENTIMETERS_PER_INCH = 2.54;
const POINTS_PER_INCH = 72;

interface TickDensitySpec {
  readonly minorStepUnits: number;
  readonly halfEvery: number | null;
  readonly majorEvery: number;
}

export function rulerUnitsToCssPixels(value: number, unit: RulerUnit): number {
  assertFinite(value, "Ruler unit value");
  switch (unit) {
    case "centimeter":
      return (value * CSS_PIXELS_PER_INCH) / CENTIMETERS_PER_INCH;
    case "inch":
      return value * CSS_PIXELS_PER_INCH;
    case "point":
      return (value * CSS_PIXELS_PER_INCH) / POINTS_PER_INCH;
  }
}

export function cssPixelsToRulerUnits(value: number, unit: RulerUnit): number {
  assertFinite(value, "CSS pixel value");
  switch (unit) {
    case "centimeter":
      return (value * CENTIMETERS_PER_INCH) / CSS_PIXELS_PER_INCH;
    case "inch":
      return value / CSS_PIXELS_PER_INCH;
    case "point":
      return (value * POINTS_PER_INCH) / CSS_PIXELS_PER_INCH;
  }
}

export function snapRulerCssPixels(
  value: number,
  unit: RulerUnit,
  fine = false,
): number {
  assertFinite(value, "Ruler snap value");
  if (fine) {
    return Math.max(0, value);
  }
  const step = rulerUnitsToCssPixels(baseSnapUnits(unit), unit);
  return Math.max(0, Math.round(value / step) * step);
}

export function snapSignedRulerCssPixels(
  value: number,
  unit: RulerUnit,
  fine = false,
): number {
  assertFinite(value, "Ruler signed snap value");
  if (fine) {
    return value;
  }
  const step = rulerUnitsToCssPixels(baseSnapUnits(unit), unit);
  return Math.round(value / step) * step;
}

/**
 * Generates deterministic 3-tier Google Docs-style ticks (`major`, `half`,
 * `minor`) anchored at `origin`. When `zoom` is low, automatically coarsens
 * tick density so labels never collide.
 */
export function createRulerTicks(
  length: number,
  unit: RulerUnit,
  origin = 0,
  zoom = 100,
): readonly RulerTick[] {
  if (
    !Number.isFinite(length) ||
    length <= 0 ||
    !Number.isFinite(origin) ||
    !Number.isFinite(zoom) ||
    zoom <= 0
  ) {
    return Object.freeze([]);
  }
  const spec = resolveTickDensity(unit, zoom);
  const minorStep = rulerUnitsToCssPixels(spec.minorStepUnits, unit);
  const minimumIndex = Math.ceil(-origin / minorStep);
  const maximumIndex = Math.floor((length - origin) / minorStep);
  const ticks = Array.from(
    { length: Math.max(0, maximumIndex - minimumIndex + 1) },
    (_, offsetIndex) => {
      const index = minimumIndex + offsetIndex;
      const absIndex = Math.abs(index);
      const major = absIndex % spec.majorEvery === 0;
      const half =
        !major && spec.halfEvery !== null && absIndex % spec.halfEvery === 0;
      const level: RulerTickLevel = major ? "major" : half ? "half" : "minor";
      const unitValue = cssPixelsToRulerUnits(index * minorStep, unit);
      return Object.freeze({
        offset: origin + index * minorStep,
        level,
        major,
        label: major ? formatUnitLabel(unitValue) : null,
      });
    },
  );
  return Object.freeze(ticks);
}

/**
 * Derive three independent vertical number scales from one Pages-owned
 * format. The top scale grows upward from the top/body seam; body and bottom
 * grow downward from their respective seams.
 */
export function createRulerVerticalRegionTicks(
  format: Readonly<Pick<PageFormat, "size" | "margins">>,
  unit: RulerUnit,
  zoom = 100,
): readonly RulerVerticalRegionTick[] {
  const pageHeight = positiveMinimum(format.size.height, "page height");
  const top = nonNegativeFinite(format.margins.top, "top margin");
  const bottom = nonNegativeFinite(format.margins.bottom, "bottom margin");
  if (top + bottom >= pageHeight) {
    throw new RangeError("Page margins must preserve a positive body region");
  }
  const body = pageHeight - top - bottom;

  return Object.freeze([
    ...mapVerticalRegionTicks({
      length: top,
      region: "top",
      regionStart: 0,
      direction: "up-from-end",
      includeOrigin: false,
      includeEnd: true,
      unit,
      zoom,
    }),
    ...mapVerticalRegionTicks({
      length: body,
      region: "body",
      regionStart: top,
      direction: "down-from-start",
      includeOrigin: true,
      includeEnd: bottom === 0,
      unit,
      zoom,
    }),
    ...mapVerticalRegionTicks({
      length: bottom,
      region: "bottom",
      regionStart: pageHeight - bottom,
      direction: "down-from-start",
      includeOrigin: true,
      includeEnd: true,
      unit,
      zoom,
    }),
  ]);
}

/**
 * Derives horizontal paper segments (left margin, columns + gutters, right
 * margin) strictly from Pages-owned format and column specs.
 */
export function createRulerHorizontalSegments(
  format: Readonly<Pick<PageFormat, "size" | "margins">>,
  columns?: PageColumns,
  activeRegion: PageStoryKind | "mixed" = "body",
): readonly RulerTrackSegment[] {
  const pageWidth = positiveMinimum(format.size.width, "page width");
  const left = clamp(
    nonNegativeFinite(format.margins.left, "left margin"),
    0,
    pageWidth,
  );
  const right = clamp(
    nonNegativeFinite(format.margins.right, "right margin"),
    0,
    Math.max(0, pageWidth - left),
  );
  const contentEnd = Math.max(left, pageWidth - right);
  const segments: RulerTrackSegment[] = [];

  if (left > 0) {
    segments.push(
      Object.freeze({
        kind: "margin-start",
        start: 0,
        end: left,
        width: left,
      }),
    );
  }

  const useColumns =
    columns !== undefined &&
    columns.count > 1 &&
    (activeRegion === "body" || activeRegion === "mixed");

  if (useColumns) {
    const colWidth = pageColumnWidth(
      {
        size: format.size,
        margins: format.margins,
        headerDistance: 0,
        footerDistance: 0,
        pageColor: null,
      },
      columns,
    );
    let cursor = left;
    for (let index = 0; index < columns.count; index += 1) {
      const colEnd =
        index === columns.count - 1
          ? contentEnd
          : Math.min(contentEnd, cursor + colWidth);
      if (colEnd > cursor) {
        segments.push(
          Object.freeze({
            kind: "column",
            start: cursor,
            end: colEnd,
            width: colEnd - cursor,
            columnIndex: index,
          }),
        );
      }
      cursor = colEnd;
      if (index < columns.count - 1 && columns.gap > 0) {
        const gutterEnd = Math.min(contentEnd, cursor + columns.gap);
        if (gutterEnd > cursor) {
          segments.push(
            Object.freeze({
              kind: "gutter",
              start: cursor,
              end: gutterEnd,
              width: gutterEnd - cursor,
            }),
          );
        }
        cursor = gutterEnd;
      }
    }
  } else if (contentEnd > left) {
    segments.push(
      Object.freeze({
        kind: "column",
        start: left,
        end: contentEnd,
        width: contentEnd - left,
        columnIndex: 0,
      }),
    );
  }

  if (right > 0) {
    segments.push(
      Object.freeze({
        kind: "margin-end",
        start: contentEnd,
        end: pageWidth,
        width: pageWidth - contentEnd,
      }),
    );
  }

  return Object.freeze(segments);
}

function mapVerticalRegionTicks(
  input: Readonly<{
    readonly length: number;
    readonly region: RulerVerticalRegion;
    readonly regionStart: number;
    readonly direction: "up-from-end" | "down-from-start";
    readonly includeOrigin: boolean;
    readonly includeEnd: boolean;
    readonly unit: RulerUnit;
    readonly zoom: number;
  }>,
): readonly RulerVerticalRegionTick[] {
  const epsilon = 1e-6;
  return Object.freeze(
    createRulerTicks(input.length, input.unit, 0, input.zoom)
      .filter(
        ({ offset }) =>
          (input.includeOrigin || offset > epsilon) &&
          (input.includeEnd || offset < input.length - epsilon),
      )
      .map((tick) =>
        Object.freeze({
          ...tick,
          region: input.region,
          localOffset: tick.offset,
          offset:
            input.direction === "up-from-end"
              ? input.regionStart + input.length - tick.offset
              : input.regionStart + tick.offset,
        }),
      ),
  );
}

export function clampHorizontalPageMargins(
  format: PageFormat,
  margins: Pick<PageMargins, "left" | "right">,
  minimumTextWidth: number,
  changedEdge?: "left" | "right",
  columns?: PageColumns,
): Pick<PageMargins, "left" | "right"> {
  const minimum = minimumRulerPageContentWidth(minimumTextWidth, columns);
  const [left, right] = clampPair(
    nonNegativeFinite(margins.left, "left margin"),
    nonNegativeFinite(margins.right, "right margin"),
    format.size.width - minimum,
    0,
    0,
    changedEdge === "left"
      ? "first"
      : changedEdge === "right"
        ? "second"
        : undefined,
    "Page width cannot preserve minimumTextWidth",
  );
  return Object.freeze({ left, right });
}

export function minimumRulerPageContentWidth(
  minimumTextWidth: number,
  columns?: PageColumns,
): number {
  const minimum = positiveMinimum(minimumTextWidth, "minimumTextWidth");
  return columns === undefined
    ? minimum
    : columns.count * minimum + columns.gap * (columns.count - 1);
}

export function clampVerticalPageMargins(
  format: PageFormat,
  margins: Pick<PageMargins, "top" | "bottom">,
  minimumTextHeight: number,
  changedEdge?: "top" | "bottom",
  minimumMargins: Partial<Pick<PageMargins, "top" | "bottom">> = {},
): Pick<PageMargins, "top" | "bottom"> {
  const minimum = positiveMinimum(minimumTextHeight, "minimumTextHeight");
  const minimumTop = nonNegativeFinite(
    minimumMargins.top ?? 0,
    "minimum top margin",
  );
  const minimumBottom = nonNegativeFinite(
    minimumMargins.bottom ?? 0,
    "minimum bottom margin",
  );
  const [top, bottom] = clampPair(
    nonNegativeFinite(margins.top, "top margin"),
    nonNegativeFinite(margins.bottom, "bottom margin"),
    format.size.height - minimum,
    minimumTop,
    minimumBottom,
    changedEdge === "top"
      ? "first"
      : changedEdge === "bottom"
        ? "second"
        : undefined,
    "Page height cannot preserve minimumTextHeight",
  );
  return Object.freeze({ top, bottom });
}

/**
 * Clamp the complete paragraph ruler model while keeping both the first line
 * and subsequent visual lines inside the editable content box.
 */
export function clampRulerBlockFormat(
  format: RulerBlockFormat,
  contentWidth: number,
  minimumTextWidth: number,
  changedField?: keyof RulerBlockFormat,
): RulerBlockFormat {
  const minimum = positiveMinimum(minimumTextWidth, "minimumTextWidth");
  assertFinite(contentWidth, "contentWidth");
  if (contentWidth < minimum) {
    throw new RangeError("Content width cannot preserve minimumTextWidth");
  }

  let startIndent = nonNegativeFinite(format.startIndent, "start indent");
  let endIndent = nonNegativeFinite(format.endIndent, "end indent");
  let firstLineIndent = finite(format.firstLineIndent, "first line indent");
  const maximumUsedStart = contentWidth - minimum;

  if (changedField === "endIndent") {
    const usedStart = Math.max(startIndent, startIndent + firstLineIndent);
    endIndent = clamp(endIndent, 0, Math.max(0, maximumUsedStart - usedStart));
  } else {
    endIndent = clamp(endIndent, 0, maximumUsedStart);
  }

  const availableStart = maximumUsedStart - endIndent;
  if (changedField === "firstLineIndent") {
    startIndent = clamp(startIndent, 0, availableStart);
    const firstLineStart = clamp(
      startIndent + firstLineIndent,
      0,
      availableStart,
    );
    firstLineIndent = firstLineStart - startIndent;
  } else if (changedField === "startIndent") {
    // A narrower page can invalidate an existing hanging indent. Repair that
    // bound before deriving the start range so subsequent lines stay in bounds.
    firstLineIndent = clamp(firstLineIndent, -availableStart, availableStart);
    const minimumStart = Math.max(0, -firstLineIndent);
    const maximumStart = Math.max(
      minimumStart,
      availableStart - Math.max(0, firstLineIndent),
    );
    startIndent = clamp(startIndent, minimumStart, maximumStart);
  } else {
    startIndent = clamp(startIndent, 0, availableStart);
    const firstLineStart = clamp(
      startIndent + firstLineIndent,
      0,
      availableStart,
    );
    firstLineIndent = firstLineStart - startIndent;
  }

  firstLineIndent =
    clamp(startIndent + firstLineIndent, 0, availableStart) - startIndent;

  return Object.freeze({ startIndent, firstLineIndent, endIndent });
}

export function clampPageHeaderFooterDistances(
  format: PageFormat,
  distances: Readonly<{
    readonly headerDistance: number;
    readonly footerDistance: number;
  }>,
  regionHeights: Partial<RulerPageRegionHeights> = {},
): Readonly<{
  readonly headerDistance: number;
  readonly footerDistance: number;
}> {
  const headerHeight = nonNegativeFinite(
    regionHeights.header ?? 0,
    "header height",
  );
  const footerHeight = nonNegativeFinite(
    regionHeights.footer ?? 0,
    "footer height",
  );
  return Object.freeze({
    headerDistance: clamp(
      nonNegativeFinite(distances.headerDistance, "header distance"),
      0,
      Math.max(0, format.margins.top - headerHeight),
    ),
    footerDistance: clamp(
      nonNegativeFinite(distances.footerDistance, "footer distance"),
      0,
      Math.max(0, format.margins.bottom - footerHeight),
    ),
  });
}

function baseSnapUnits(unit: RulerUnit): number {
  return unit === "centimeter" ? 0.25 : unit === "inch" ? 0.125 : 6;
}

function resolveTickDensity(unit: RulerUnit, zoom: number): TickDensitySpec {
  const scale = zoom / 100;
  if (unit === "centimeter") {
    const cmPx = rulerUnitsToCssPixels(1, "centimeter") * scale;
    if (cmPx < 18) {
      return { minorStepUnits: 1, halfEvery: null, majorEvery: 2 };
    }
    if (cmPx < 28) {
      return { minorStepUnits: 0.5, halfEvery: null, majorEvery: 2 };
    }
    return { minorStepUnits: 0.25, halfEvery: 2, majorEvery: 4 };
  }
  if (unit === "inch") {
    const inchPx = rulerUnitsToCssPixels(1, "inch") * scale;
    if (inchPx < 24) {
      return { minorStepUnits: 0.5, halfEvery: 2, majorEvery: 4 };
    }
    if (inchPx < 48) {
      return { minorStepUnits: 0.25, halfEvery: 2, majorEvery: 4 };
    }
    return { minorStepUnits: 0.125, halfEvery: 4, majorEvery: 8 };
  }
  const majorPtPx = rulerUnitsToCssPixels(72, "point") * scale;
  if (majorPtPx < 36) {
    return { minorStepUnits: 36, halfEvery: 2, majorEvery: 4 };
  }
  if (majorPtPx < 56) {
    return { minorStepUnits: 18, halfEvery: 2, majorEvery: 4 };
  }
  return { minorStepUnits: 6, halfEvery: 6, majorEvery: 12 };
}

function clampPair(
  firstValue: number,
  secondValue: number,
  maximumCombined: number,
  firstMinimum: number,
  secondMinimum: number,
  changed?: "first" | "second",
  impossibleMessage = "Pair constraints cannot be satisfied",
): readonly [number, number] {
  if (
    !Number.isFinite(maximumCombined) ||
    maximumCombined < firstMinimum + secondMinimum
  ) {
    throw new RangeError(impossibleMessage);
  }
  let first = Math.max(firstMinimum, firstValue);
  let second = Math.max(secondMinimum, secondValue);
  if (first + second <= maximumCombined) {
    return Object.freeze([first, second]);
  }

  if (changed === "first") {
    second = Math.min(second, maximumCombined - firstMinimum);
    first = Math.min(first, maximumCombined - second);
    return Object.freeze([first, second]);
  }
  if (changed === "second") {
    first = Math.min(first, maximumCombined - secondMinimum);
    second = Math.min(second, maximumCombined - first);
    return Object.freeze([first, second]);
  }

  let overflow = first + second - maximumCombined;
  if (first - firstMinimum >= second - secondMinimum) {
    const reduction = Math.min(first - firstMinimum, overflow);
    first -= reduction;
    overflow -= reduction;
    second -= overflow;
  } else {
    const reduction = Math.min(second - secondMinimum, overflow);
    second -= reduction;
    overflow -= reduction;
    first -= overflow;
  }
  return Object.freeze([first, second]);
}

function formatUnitLabel(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

function positiveMinimum(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
  return value;
}

function nonNegativeFinite(value: number, name: string): number {
  assertFinite(value, name);
  return Math.max(0, value);
}

function finite(value: number, name: string): number {
  assertFinite(value, name);
  return value;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${name} must be finite`);
  }
}
