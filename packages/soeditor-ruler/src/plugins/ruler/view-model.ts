import { DEFAULT_PAGE_FORMAT, type PageFormat } from "@soeditor/pages";

import type { RulerSelectionPageRegion } from "../../editing/selection.js";
import type { RulerSnapshot } from "../../headless/snapshot.js";
import { DEFAULT_RULER_BLOCK_FORMAT } from "../../model/block-format.js";
import {
  getRulerSurfaceCapabilities,
  type RulerSurfaceCapabilities,
  type RulerSurfaceMode,
} from "../../model/capabilities.js";
import {
  DEFAULT_RULER_GEOMETRY_CONFIG,
  createRulerHorizontalSegments,
  createRulerTicks,
  createRulerVerticalRegionTicks,
  cssPixelsToRulerUnits,
  minimumRulerPageContentWidth,
  type RulerGeometryConfig,
  type RulerPageRegionHeights,
  type RulerTickLevel,
  type RulerTrackSegmentKind,
  type RulerUnit,
  type RulerVerticalRegion,
} from "../../model/geometry.js";
import {
  getRulerHorizontalContentWidth,
  getRulerHorizontalHandleRange,
  getRulerVerticalHandleRange,
  type RulerHandle,
  type RulerHorizontalHandle,
  type RulerHorizontalValues,
  type RulerVerticalHandle,
  type RulerVerticalValues,
} from "../../model/interaction.js";

export interface RulerLabels {
  readonly horizontalRuler: string;
  readonly verticalRuler: string;
  readonly pageMarginLeft: string;
  readonly pageMarginRight: string;
  readonly pageMarginTop: string;
  readonly pageMarginBottom: string;
  readonly paragraphStart: string;
  readonly paragraphFirstLine: string;
  readonly paragraphEnd: string;
  readonly headerDistance: string;
  readonly footerDistance: string;
  readonly mixedValue: string;
  readonly unsupportedInCanvas: string;
}

export const DEFAULT_RULER_LABELS: RulerLabels = Object.freeze({
  horizontalRuler: "水平标尺",
  verticalRuler: "垂直标尺",
  pageMarginLeft: "左页边距",
  pageMarginRight: "右页边距",
  pageMarginTop: "上页边距",
  pageMarginBottom: "下页边距",
  paragraphStart: "左缩进",
  paragraphFirstLine: "首行缩进",
  paragraphEnd: "右缩进",
  headerDistance: "页眉距页面顶部",
  footerDistance: "页脚距页面底部",
  mixedValue: "混合值",
  unsupportedInCanvas: "Canvas 模式暂不支持",
});

export interface RulerViewOptions {
  readonly surfaceMode: RulerSurfaceMode;
  readonly zoom: number;
  readonly unit: RulerUnit;
  readonly labels: RulerLabels;
  readonly geometry: RulerGeometryConfig;
  readonly fallbackPageFormat: PageFormat;
}

export type RulerHorizontalHandleKind =
  "margin" | "first-line" | "indent-start" | "indent-end";

export type RulerVerticalHandleKind = "margin" | "region-distance";

export interface RulerViewSegment {
  readonly kind: RulerTrackSegmentKind;
  readonly start: number;
  readonly end: number;
  readonly width: number;
  readonly startPercent: number;
  readonly widthPercent: number;
  readonly columnIndex?: number;
}

export interface RulerViewTick {
  readonly offset: number;
  readonly percent: number;
  readonly level: RulerTickLevel;
  readonly major: boolean;
  readonly label: string | null;
  readonly displayLabel: string | null;
  readonly isOrigin: boolean;
  readonly inMargin: boolean;
}

export interface RulerVerticalViewTick extends RulerViewTick {
  readonly region: RulerVerticalRegion;
  readonly localOffset: number;
}

export interface RulerHandleViewModel<
  THandle extends RulerHandle = RulerHandle,
  TKind extends string = RulerHorizontalHandleKind | RulerVerticalHandleKind,
> {
  readonly id: THandle;
  readonly kind: TKind;
  readonly axis: "horizontal" | "vertical";
  readonly position: number;
  readonly percent: number;
  readonly value: number;
  readonly minimum: number;
  readonly maximum: number;
  readonly disabled: boolean;
  readonly unsupported: boolean;
  readonly mixed: boolean;
  readonly dragging: boolean;
  readonly hidden: boolean;
  readonly label: string;
  readonly valueText: string;
  readonly title: string;
  readonly ariaValueNow: number | null;
  readonly ariaValueMin: number;
  readonly ariaValueMax: number;
}

export interface RulerHorizontalViewModel {
  readonly pageActive: boolean;
  readonly direction: "ltr" | "rtl" | "mixed";
  readonly documentLength: number;
  readonly scaledLength: number;
  readonly marginStart: number;
  readonly marginStartPercent: number;
  readonly marginEnd: number;
  readonly marginEndPercent: number;
  readonly segments: readonly RulerViewSegment[];
  readonly ticks: readonly RulerViewTick[];
  readonly ticksFingerprint: string;
  readonly handles: readonly RulerHandleViewModel<
    RulerHorizontalHandle,
    RulerHorizontalHandleKind
  >[];
}

export interface RulerVerticalViewModel {
  readonly visible: boolean;
  readonly pageActive: boolean;
  readonly activeRegion: RulerSelectionPageRegion;
  readonly documentLength: number;
  readonly scaledLength: number;
  readonly marginTop: number;
  readonly marginTopPercent: number;
  readonly marginBottom: number;
  readonly marginBottomPercent: number;
  readonly ticks: readonly RulerVerticalViewTick[];
  readonly ticksFingerprint: string;
  readonly handles: readonly RulerHandleViewModel<
    RulerVerticalHandle,
    RulerVerticalHandleKind
  >[];
}

export interface RulerGuideViewModel {
  readonly axis: "horizontal" | "vertical";
  readonly handle: RulerHandle;
  readonly percent: number;
  readonly valueText: string;
}

export interface RulerViewModel {
  readonly surfaceMode: RulerSurfaceMode;
  readonly capabilities: RulerSurfaceCapabilities;
  readonly dragging: boolean;
  readonly horizontal: RulerHorizontalViewModel;
  readonly vertical: RulerVerticalViewModel;
  readonly guide: RulerGuideViewModel | null;
}

export interface BuildRulerViewModelInput {
  readonly snapshot: RulerSnapshot;
  readonly editable: boolean;
  readonly view: RulerViewOptions;
  readonly activeHandle: RulerHandle | null;
  readonly horizontalPreview: RulerHorizontalValues | null;
  readonly verticalPreview: RulerVerticalValues | null;
}

export function deriveRulerHorizontalValues(
  snapshot: RulerSnapshot,
  format: PageFormat,
): RulerHorizontalValues {
  const block =
    snapshot.block?.targets[0]?.format ?? DEFAULT_RULER_BLOCK_FORMAT;
  return Object.freeze({
    pageMarginLeft: format.margins.left,
    pageMarginRight: format.margins.right,
    contentWidth:
      snapshot.block?.contentWidth ??
      format.size.width - format.margins.left - format.margins.right,
    ...(snapshot.page === null
      ? {}
      : {
          pageColumns: snapshot.page.columns,
          pageRegion: snapshot.page.activeRegion,
        }),
    startIndent: snapshot.block?.startIndent ?? block.startIndent,
    firstLineIndent: snapshot.block?.firstLineIndent ?? block.firstLineIndent,
    endIndent: snapshot.block?.endIndent ?? block.endIndent,
  });
}

export function resolveRulerRegionHeights(
  snapshot: RulerSnapshot,
  format: PageFormat,
  surfaceMode: RulerSurfaceMode,
): RulerPageRegionHeights {
  const page = snapshot.page;
  if (
    surfaceMode === "canvas" &&
    page?.regionHeights !== null &&
    page?.regionHeights !== undefined
  ) {
    return page.regionHeights;
  }
  return Object.freeze({
    header: Math.max(0, format.margins.top - format.headerDistance),
    footer: Math.max(0, format.margins.bottom - format.footerDistance),
  });
}

export function deriveRulerVerticalValues(
  snapshot: RulerSnapshot,
  format: PageFormat,
  surfaceMode: RulerSurfaceMode,
): RulerVerticalValues {
  const regionHeights = resolveRulerRegionHeights(
    snapshot,
    format,
    surfaceMode,
  );
  return Object.freeze({
    pageMarginTop: regionHeights.bodyTop ?? format.margins.top,
    pageMarginBottom:
      regionHeights.bodyBottom === undefined
        ? format.margins.bottom
        : format.size.height - regionHeights.bodyBottom,
    headerDistance: format.headerDistance,
    footerDistance: format.footerDistance,
    headerHeight: regionHeights.header,
    footerHeight: regionHeights.footer,
  });
}

export function resolveRulerDirection(snapshot: RulerSnapshot): "ltr" | "rtl" {
  return snapshot.block?.direction === "rtl" ? "rtl" : "ltr";
}

export function formatRulerValue(
  valueInUnits: number,
  unit: RulerUnit,
): string {
  const suffix = unit === "centimeter" ? "cm" : unit === "inch" ? "in" : "pt";
  return `${valueInUnits.toFixed(2)} ${suffix}`;
}

export function buildRulerViewModel(
  input: BuildRulerViewModelInput,
): RulerViewModel {
  const { snapshot, editable, view, activeHandle } = input;
  const capabilities = getRulerSurfaceCapabilities(view.surfaceMode);
  const format =
    snapshot.page?.format ?? view.fallbackPageFormat ?? DEFAULT_PAGE_FORMAT;
  const geometry = view.geometry ?? DEFAULT_RULER_GEOMETRY_CONFIG;
  const scale = view.zoom / 100;

  const horizontalValues =
    input.horizontalPreview ?? deriveRulerHorizontalValues(snapshot, format);
  const verticalValues =
    input.verticalPreview ??
    deriveRulerVerticalValues(snapshot, format, view.surfaceMode);

  const horizontal = buildHorizontalViewModel({
    snapshot,
    values: horizontalValues,
    format,
    view,
    geometry,
    capabilities,
    editable,
    activeHandle,
    scale,
  });

  const vertical = buildVerticalViewModel({
    snapshot,
    values: verticalValues,
    format,
    view,
    geometry,
    editable,
    activeHandle,
    scale,
  });

  let guide: RulerGuideViewModel | null = null;
  if (activeHandle !== null) {
    const matched =
      horizontal.handles.find((h) => h.id === activeHandle) ??
      vertical.handles.find((h) => h.id === activeHandle);
    if (matched !== undefined) {
      guide = Object.freeze({
        axis: matched.axis,
        handle: matched.id,
        percent: matched.percent,
        valueText: matched.valueText,
      });
    }
  }

  return Object.freeze({
    surfaceMode: view.surfaceMode,
    capabilities,
    dragging: activeHandle !== null,
    horizontal,
    vertical,
    guide,
  });
}

function buildHorizontalViewModel(input: {
  readonly snapshot: RulerSnapshot;
  readonly values: RulerHorizontalValues;
  readonly format: PageFormat;
  readonly view: RulerViewOptions;
  readonly geometry: RulerGeometryConfig;
  readonly capabilities: RulerSurfaceCapabilities;
  readonly editable: boolean;
  readonly activeHandle: RulerHandle | null;
  readonly scale: number;
}): RulerHorizontalViewModel {
  const {
    snapshot,
    values,
    format,
    view,
    geometry,
    capabilities,
    editable,
    activeHandle,
    scale,
  } = input;
  const pageWidth = format.size.width;
  const direction = resolveRulerDirection(snapshot);
  const contentWidth = getRulerHorizontalContentWidth(values, format);
  const minimumPageContent = minimumRulerPageContentWidth(
    geometry.minimumTextWidth,
    values.pageColumns,
  );
  const pageDisabled =
    !editable || snapshot.page === null || minimumPageContent > pageWidth;
  const blockDisabled =
    !editable ||
    snapshot.block === null ||
    contentWidth < geometry.minimumTextWidth ||
    snapshot.block.direction === "mixed";

  const previewFormat = {
    size: format.size,
    margins: {
      ...format.margins,
      left: values.pageMarginLeft,
      right: values.pageMarginRight,
    },
  };

  const segments = Object.freeze(
    createRulerHorizontalSegments(
      previewFormat,
      values.pageColumns,
      values.pageRegion ?? "body",
    ).map((segment) =>
      Object.freeze({
        ...segment,
        startPercent: toPercent(segment.start, pageWidth),
        widthPercent: toPercent(segment.width, pageWidth),
      }),
    ),
  );

  const rawTicks = createRulerTicks(
    pageWidth,
    view.unit,
    values.pageMarginLeft,
    view.zoom,
  );
  const contentRight = pageWidth - values.pageMarginRight;
  const ticks = Object.freeze(
    rawTicks.map((tick) => {
      const isOrigin = tick.label === "0";
      const inMargin =
        tick.offset < values.pageMarginLeft - 0.5 ||
        tick.offset > contentRight + 0.5;
      const displayLabel =
        tick.label === null || isOrigin
          ? null
          : tick.label.startsWith("-")
            ? tick.label.slice(1)
            : tick.label;
      return Object.freeze({
        ...tick,
        percent: toPercent(tick.offset, pageWidth),
        displayLabel,
        isOrigin,
        inMargin,
      });
    }),
  );

  const contentStart = values.pageMarginLeft;
  const contentEnd = pageWidth - values.pageMarginRight;

  const paragraphStartPosition =
    direction === "rtl"
      ? contentEnd - values.startIndent
      : contentStart + values.startIndent;
  const firstLineVisualIndent = values.startIndent + values.firstLineIndent;
  const paragraphFirstLinePosition =
    direction === "rtl"
      ? contentEnd - firstLineVisualIndent
      : contentStart + firstLineVisualIndent;
  const paragraphEndPosition =
    direction === "rtl"
      ? contentStart + values.endIndent
      : contentEnd - values.endIndent;

  const leftRange = getRulerHorizontalHandleRange(
    "page-margin-left",
    values,
    format,
    geometry,
  );
  const rightRange = getRulerHorizontalHandleRange(
    "page-margin-right",
    values,
    format,
    geometry,
  );
  const firstLineRange = getRulerHorizontalHandleRange(
    "paragraph-first-line",
    values,
    format,
    geometry,
  );
  const startRange = getRulerHorizontalHandleRange(
    "paragraph-start",
    values,
    format,
    geometry,
  );
  const endRange = getRulerHorizontalHandleRange(
    "paragraph-end",
    values,
    format,
    geometry,
  );

  const firstLineUnsupported = !capabilities.paragraphFirstLineIndent;

  const handles: readonly RulerHandleViewModel<
    RulerHorizontalHandle,
    RulerHorizontalHandleKind
  >[] = Object.freeze([
    createHandleViewModel({
      id: "page-margin-left",
      kind: "margin",
      axis: "horizontal",
      position: values.pageMarginLeft,
      total: pageWidth,
      value: values.pageMarginLeft,
      minimum: leftRange.minimum,
      maximum: leftRange.maximum,
      disabled: pageDisabled,
      unsupported: false,
      mixed: false,
      dragging: activeHandle === "page-margin-left",
      hidden: false,
      label: view.labels.pageMarginLeft,
      unit: view.unit,
      labels: view.labels,
    }),
    createHandleViewModel({
      id: "paragraph-first-line",
      kind: "first-line",
      axis: "horizontal",
      position: paragraphFirstLinePosition,
      total: pageWidth,
      value: firstLineVisualIndent,
      minimum: firstLineRange.minimum,
      maximum: firstLineRange.maximum,
      disabled: blockDisabled || firstLineUnsupported,
      unsupported: firstLineUnsupported,
      mixed:
        snapshot.block?.firstLineIndent === null ||
        snapshot.block?.startIndent === null,
      dragging: activeHandle === "paragraph-first-line",
      hidden: false,
      label: view.labels.paragraphFirstLine,
      unit: view.unit,
      labels: view.labels,
    }),
    createHandleViewModel({
      id: "paragraph-start",
      kind: "indent-start",
      axis: "horizontal",
      position: paragraphStartPosition,
      total: pageWidth,
      value: values.startIndent,
      minimum: startRange.minimum,
      maximum: startRange.maximum,
      disabled: blockDisabled,
      unsupported: false,
      mixed: snapshot.block?.startIndent === null,
      dragging: activeHandle === "paragraph-start",
      hidden: false,
      label: view.labels.paragraphStart,
      unit: view.unit,
      labels: view.labels,
    }),
    createHandleViewModel({
      id: "paragraph-end",
      kind: "indent-end",
      axis: "horizontal",
      position: paragraphEndPosition,
      total: pageWidth,
      value: values.endIndent,
      minimum: endRange.minimum,
      maximum: endRange.maximum,
      disabled: blockDisabled,
      unsupported: false,
      mixed: snapshot.block?.endIndent === null,
      dragging: activeHandle === "paragraph-end",
      hidden: false,
      label: view.labels.paragraphEnd,
      unit: view.unit,
      labels: view.labels,
    }),
    createHandleViewModel({
      id: "page-margin-right",
      kind: "margin",
      axis: "horizontal",
      position: pageWidth - values.pageMarginRight,
      total: pageWidth,
      value: values.pageMarginRight,
      minimum: rightRange.minimum,
      maximum: rightRange.maximum,
      disabled: pageDisabled,
      unsupported: false,
      mixed: false,
      dragging: activeHandle === "page-margin-right",
      hidden: false,
      label: view.labels.pageMarginRight,
      unit: view.unit,
      labels: view.labels,
    }),
  ]);

  return Object.freeze({
    pageActive: snapshot.page !== null,
    direction: snapshot.block?.direction ?? "ltr",
    documentLength: pageWidth,
    scaledLength: pageWidth * scale,
    marginStart: values.pageMarginLeft,
    marginStartPercent: toPercent(values.pageMarginLeft, pageWidth),
    marginEnd: values.pageMarginRight,
    marginEndPercent: toPercent(values.pageMarginRight, pageWidth),
    segments,
    ticks,
    ticksFingerprint: `h:${view.unit}:${view.zoom}:${pageWidth}:${values.pageMarginLeft}:${values.pageMarginRight}`,
    handles,
  });
}

function buildVerticalViewModel(input: {
  readonly snapshot: RulerSnapshot;
  readonly values: RulerVerticalValues;
  readonly format: PageFormat;
  readonly view: RulerViewOptions;
  readonly geometry: RulerGeometryConfig;
  readonly editable: boolean;
  readonly activeHandle: RulerHandle | null;
  readonly scale: number;
}): RulerVerticalViewModel {
  const {
    snapshot,
    values,
    format,
    view,
    geometry,
    editable,
    activeHandle,
    scale,
  } = input;
  const pageHeight = format.size.height;
  const pageDisabled = !editable || snapshot.page === null;
  const activeRegion = snapshot.page?.activeRegion ?? "body";

  const rawTicks = createRulerVerticalRegionTicks(
    {
      size: format.size,
      margins: {
        ...format.margins,
        top: values.pageMarginTop,
        bottom: values.pageMarginBottom,
      },
    },
    view.unit,
    view.zoom,
  );
  const ticks = Object.freeze(
    rawTicks.map((tick) =>
      Object.freeze({
        ...tick,
        percent: toPercent(tick.offset, pageHeight),
        displayLabel: tick.label,
        isOrigin: tick.localOffset === 0,
        inMargin: tick.region !== "body",
      }),
    ),
  );

  const topRange = getRulerVerticalHandleRange(
    "page-margin-top",
    values,
    format,
    geometry,
  );
  const bottomRange = getRulerVerticalHandleRange(
    "page-margin-bottom",
    values,
    format,
    geometry,
  );
  const headerRange = getRulerVerticalHandleRange(
    "header-distance",
    values,
    format,
    geometry,
  );
  const footerRange = getRulerVerticalHandleRange(
    "footer-distance",
    values,
    format,
    geometry,
  );

  const handles: readonly RulerHandleViewModel<
    RulerVerticalHandle,
    RulerVerticalHandleKind
  >[] = Object.freeze([
    createHandleViewModel({
      id: "page-margin-top",
      kind: "margin",
      axis: "vertical",
      position: values.pageMarginTop,
      total: pageHeight,
      value: values.pageMarginTop,
      minimum: topRange.minimum,
      maximum: topRange.maximum,
      disabled: pageDisabled,
      unsupported: false,
      mixed: false,
      dragging: activeHandle === "page-margin-top",
      hidden: false,
      label: view.labels.pageMarginTop,
      unit: view.unit,
      labels: view.labels,
    }),
    createHandleViewModel({
      id: "header-distance",
      kind: "region-distance",
      axis: "vertical",
      position: values.headerDistance,
      total: pageHeight,
      value: values.headerDistance,
      minimum: headerRange.minimum,
      maximum: headerRange.maximum,
      disabled: pageDisabled,
      unsupported: false,
      mixed: false,
      dragging: activeHandle === "header-distance",
      hidden: activeRegion !== "header",
      label: view.labels.headerDistance,
      unit: view.unit,
      labels: view.labels,
    }),
    createHandleViewModel({
      id: "footer-distance",
      kind: "region-distance",
      axis: "vertical",
      position: pageHeight - values.footerDistance,
      total: pageHeight,
      value: values.footerDistance,
      minimum: footerRange.minimum,
      maximum: footerRange.maximum,
      disabled: pageDisabled,
      unsupported: false,
      mixed: false,
      dragging: activeHandle === "footer-distance",
      hidden: activeRegion !== "footer",
      label: view.labels.footerDistance,
      unit: view.unit,
      labels: view.labels,
    }),
    createHandleViewModel({
      id: "page-margin-bottom",
      kind: "margin",
      axis: "vertical",
      position: pageHeight - values.pageMarginBottom,
      total: pageHeight,
      value: values.pageMarginBottom,
      minimum: bottomRange.minimum,
      maximum: bottomRange.maximum,
      disabled: pageDisabled,
      unsupported: false,
      mixed: false,
      dragging: activeHandle === "page-margin-bottom",
      hidden: false,
      label: view.labels.pageMarginBottom,
      unit: view.unit,
      labels: view.labels,
    }),
  ]);

  return Object.freeze({
    visible: view.surfaceMode === "canvas",
    pageActive: snapshot.page !== null,
    activeRegion,
    documentLength: pageHeight,
    scaledLength: pageHeight * scale,
    marginTop: values.pageMarginTop,
    marginTopPercent: toPercent(values.pageMarginTop, pageHeight),
    marginBottom: values.pageMarginBottom,
    marginBottomPercent: toPercent(values.pageMarginBottom, pageHeight),
    ticks,
    ticksFingerprint: `v:${view.unit}:${view.zoom}:${pageHeight}:${values.pageMarginTop}:${values.pageMarginBottom}`,
    handles,
  });
}

function createHandleViewModel<
  THandle extends RulerHandle,
  TKind extends string,
>(input: {
  readonly id: THandle;
  readonly kind: TKind;
  readonly axis: "horizontal" | "vertical";
  readonly position: number;
  readonly total: number;
  readonly value: number;
  readonly minimum: number;
  readonly maximum: number;
  readonly disabled: boolean;
  readonly unsupported: boolean;
  readonly mixed: boolean;
  readonly dragging: boolean;
  readonly hidden: boolean;
  readonly label: string;
  readonly unit: RulerUnit;
  readonly labels: RulerLabels;
}): RulerHandleViewModel<THandle, TKind> {
  const valueInUnits = cssPixelsToRulerUnits(input.value, input.unit);
  const minInUnits = cssPixelsToRulerUnits(input.minimum, input.unit);
  const maxInUnits = cssPixelsToRulerUnits(
    Math.max(input.minimum, input.maximum),
    input.unit,
  );
  const valueText = input.mixed
    ? input.labels.mixedValue
    : formatRulerValue(valueInUnits, input.unit);
  const title = input.unsupported
    ? `${input.label}：${input.labels.unsupportedInCanvas}`
    : `${input.label}：${valueText}`;
  return Object.freeze({
    id: input.id,
    kind: input.kind,
    axis: input.axis,
    position: input.position,
    percent: toPercent(input.position, input.total),
    value: input.value,
    minimum: input.minimum,
    maximum: input.maximum,
    disabled: input.disabled,
    unsupported: input.unsupported,
    mixed: input.mixed,
    dragging: input.dragging,
    hidden: input.hidden,
    label: input.label,
    valueText,
    title,
    ariaValueNow: input.mixed ? null : valueInUnits,
    ariaValueMin: minInUnits,
    ariaValueMax: maxInUnits,
  });
}

function toPercent(value: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) {
    return 0;
  }
  return (Math.max(0, Math.min(total, value)) / total) * 100;
}
