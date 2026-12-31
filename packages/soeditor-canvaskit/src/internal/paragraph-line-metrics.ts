import type {
  CanvasKit,
  LineMetrics,
  ParagraphStyle,
  RectWithDirection,
} from "canvaskit-wasm";

import { ParagraphLayoutError, TextIndexMap } from "@soeditor/render-kernel";
import type {
  ParagraphInput,
  ParagraphLineFragment,
  ParagraphLineMetricResolution,
  ParagraphLineMetricStyle,
  ParagraphPlaceholder,
  ParagraphStyleSpec,
  TextStyleSpec,
} from "@soeditor/render-kernel";
import type {
  CanvasKitFontRegistry,
  FontVerticalMetrics,
} from "./font-registry.js";
import { toCanvasKitFontStyle } from "./font-style.js";
import type { ParagraphGeometry } from "./paragraph-word-break.js";
import type { NormalizedParagraphInput } from "./paragraph-input.js";

/**
 * Stateless stable-metric compiler and CanvasKit line snapshot normalizer.
 * Native Paragraph construction, deletion and artifact ownership stay with
 * `paragraph-artifact`.
 */
interface ParagraphLineMetricCandidate {
  readonly strutStyle: NonNullable<ParagraphStyle["strutStyle"]>;
  readonly resolution: ParagraphLineMetricResolution;
  readonly validationStyle: ParagraphLineMetricStyle;
}

interface StableLineStrutBox {
  readonly ascent: number;
  readonly descent: number;
}

const STABLE_STRUT_BOX_EPSILON = 0.01;
const PLACEHOLDER_ONLY_STRUT_ROUNDING_TOLERANCE = 1;

/**
 * Stable forced-strut candidate for a paragraph whose source has one metric
 * tuple.
 *
 * A CSS line box is never shorter than the block container's strut (its
 * primary font and line-height), even when every inline run is smaller. The
 * paragraph `baseStyle` is that resolved block typography, so the forced strut
 * is the larger of the run tuple box and the base strut box. When neither box
 * contains the other a single forced strut cannot express their union, and the
 * paragraph uses natural layout over the soft block strut instead.
 */
export function paragraphLineMetricCandidate(
  registry: CanvasKitFontRegistry,
  input: ParagraphInput & NormalizedParagraphInput,
): ParagraphLineMetricCandidate | undefined {
  const tuple = input.lineMetricStyle;
  if (tuple === undefined) {
    return undefined;
  }
  const style = dominantLineMetricStyle(
    registry,
    tuple,
    baseStrutLineMetricStyle(input.baseStyle),
  );
  if (style === undefined) {
    return undefined;
  }
  return Object.freeze({
    strutStyle: forcedStrut(registry.canvasKit, style),
    resolution: Object.freeze({
      mode:
        input.placeholders.length === 0
          ? ("stable-primary" as const)
          : ("stable-placeholder" as const),
      style,
    }),
    validationStyle: style,
  });
}

/**
 * The CSS strut of the paragraph's block container, applied without forcing:
 * SkParagraph advances each line by the union of this box and its runs'
 * boxes. `getLineMetrics()` keeps reporting the runs' own ascent/descent, so
 * natural line rectangles remain the glyph line while flow height follows
 * the strut-aware native advance.
 */
export function softBlockStrut(
  canvasKit: CanvasKit,
  baseStyle: TextStyleSpec,
): NonNullable<ParagraphStyle["strutStyle"]> {
  return {
    strutEnabled: true,
    forceStrutHeight: false,
    fontFamilies: [baseStyle.fontFamilies[0]!],
    fontStyle: toCanvasKitFontStyle(canvasKit, {
      ...(baseStyle.fontWeight === undefined
        ? {}
        : { weight: baseStyle.fontWeight }),
      ...(baseStyle.fontWidth === undefined
        ? {}
        : { width: baseStyle.fontWidth }),
      ...(baseStyle.fontSlant === undefined
        ? {}
        : { slant: baseStyle.fontSlant }),
    }),
    fontSize: baseStyle.fontSize,
    ...(baseStyle.heightMultiplier === undefined
      ? {}
      : { heightMultiplier: baseStyle.heightMultiplier }),
    ...(baseStyle.halfLeading === undefined
      ? {}
      : { halfLeading: baseStyle.halfLeading }),
  };
}

function baseStrutLineMetricStyle(
  baseStyle: TextStyleSpec,
): ParagraphLineMetricStyle | undefined {
  if (baseStyle.heightMultiplier === undefined) return undefined;
  return Object.freeze({
    fontFamily: baseStyle.fontFamilies[0]!,
    fontSize: baseStyle.fontSize,
    ...(baseStyle.fontWeight === undefined
      ? {}
      : { fontWeight: baseStyle.fontWeight }),
    ...(baseStyle.fontWidth === undefined
      ? {}
      : { fontWidth: baseStyle.fontWidth }),
    ...(baseStyle.fontSlant === undefined
      ? {}
      : { fontSlant: baseStyle.fontSlant }),
    heightMultiplier: baseStyle.heightMultiplier,
    ...(baseStyle.halfLeading === undefined
      ? {}
      : { halfLeading: baseStyle.halfLeading }),
  });
}

function dominantLineMetricStyle(
  registry: CanvasKitFontRegistry,
  tuple: ParagraphLineMetricStyle,
  base: ParagraphLineMetricStyle | undefined,
): ParagraphLineMetricStyle | undefined {
  if (base === undefined) {
    // Without a declared block line-height there is no recipe box for the
    // block strut to force; keep it soft so SkParagraph forms the union.
    return undefined;
  }
  if (sameLineMetricStyle(tuple, base)) return tuple;
  const tupleBox = strutBox(registry, tuple);
  const baseBox = strutBox(registry, base);
  if (boxContains(tupleBox, baseBox)) return tuple;
  if (boxContains(baseBox, tupleBox)) return base;
  return undefined;
}

function sameLineMetricStyle(
  left: ParagraphLineMetricStyle,
  right: ParagraphLineMetricStyle,
): boolean {
  return (
    left.fontFamily === right.fontFamily &&
    left.fontSize === right.fontSize &&
    (left.fontWeight ?? 400) === (right.fontWeight ?? 400) &&
    (left.fontWidth ?? "normal") === (right.fontWidth ?? "normal") &&
    (left.fontSlant ?? "upright") === (right.fontSlant ?? "upright") &&
    left.heightMultiplier === right.heightMultiplier &&
    (left.halfLeading ?? false) === (right.halfLeading ?? false)
  );
}

/** SkParagraph's height-override strut box for one recipe (`resolveStrut`). */
function strutBox(
  registry: CanvasKitFontRegistry,
  style: ParagraphLineMetricStyle,
): StableLineStrutBox {
  const metrics: FontVerticalMetrics = registry.fontVerticalMetrics(
    style.fontFamily,
    {
      ...(style.fontWeight === undefined ? {} : { weight: style.fontWeight }),
      ...(style.fontWidth === undefined ? {} : { width: style.fontWidth }),
      ...(style.fontSlant === undefined ? {} : { slant: style.fontSlant }),
    },
    style.fontSize,
  );
  const height = style.fontSize * style.heightMultiplier;
  if (style.halfLeading === true) {
    const flexible = (height - metrics.ascent - metrics.descent) / 2;
    return Object.freeze({
      ascent: metrics.ascent + flexible,
      descent: metrics.descent + flexible,
    });
  }
  const natural = metrics.ascent + metrics.descent + metrics.leading;
  const scale = natural === 0 ? style.heightMultiplier : height / natural;
  return Object.freeze({
    ascent: metrics.ascent * scale,
    descent: metrics.descent * scale,
  });
}

function boxContains(
  outer: StableLineStrutBox,
  inner: StableLineStrutBox,
): boolean {
  return (
    outer.ascent >= inner.ascent - STABLE_STRUT_BOX_EPSILON &&
    outer.descent >= inner.descent - STABLE_STRUT_BOX_EPSILON
  );
}

function forcedStrut(
  canvasKit: CanvasKit,
  style: ParagraphLineMetricStyle,
): NonNullable<ParagraphStyle["strutStyle"]> {
  return {
    strutEnabled: true,
    forceStrutHeight: true,
    fontFamilies: [style.fontFamily],
    fontStyle: toCanvasKitFontStyle(canvasKit, {
      ...(style.fontWeight === undefined ? {} : { weight: style.fontWeight }),
      ...(style.fontWidth === undefined ? {} : { width: style.fontWidth }),
      ...(style.fontSlant === undefined ? {} : { slant: style.fontSlant }),
    }),
    fontSize: style.fontSize,
    heightMultiplier: style.heightMultiplier,
    ...(style.halfLeading === undefined
      ? {}
      : { halfLeading: style.halfLeading }),
  };
}

export function paragraphFitsStableMetricCandidate(
  paragraph: ParagraphGeometry,
  placeholders: readonly ParagraphPlaceholder[],
  placeholderOnly: boolean,
  canvasKit: CanvasKit,
  style: ParagraphLineMetricStyle | undefined,
): boolean {
  if (style === undefined) return false;
  const lines = paragraph.getLineMetrics();
  if (lines.length === 0) return false;
  const strutBox = deriveStableLineStrutBox(
    paragraph,
    canvasKit,
    lines,
    style,
    placeholders,
  );
  if (strutBox === undefined) return false;
  return (
    placeholders.length === 0 ||
    placeholdersFitForcedBaseStrut(
      paragraph,
      placeholders,
      lines,
      strutBox,
      placeholderOnly,
    )
  );
}

function placeholdersFitForcedBaseStrut(
  paragraph: ParagraphGeometry,
  placeholders: readonly ParagraphPlaceholder[],
  lines: readonly LineMetrics[],
  strutBox: StableLineStrutBox,
  placeholderOnly: boolean,
): boolean {
  const paragraphHeight = paragraph.getHeight();
  const rects = paragraph.getRectsForPlaceholders();
  if (!Number.isFinite(paragraphHeight) || paragraphHeight < 0) {
    return false;
  }
  // Placeholder-only candidates require one proven line. A
  // Kernel-authored mixed paragraph may wrap while retaining the same
  // validated strut on every line; each placeholder is then checked against
  // the exact line that owns its U+FFFC unit.
  if (
    lines.length === 0 ||
    (placeholderOnly && lines.length !== 1) ||
    rects.length !== placeholders.length
  ) {
    return false;
  }
  return placeholders.every((placeholder, index) => {
    const baselineOffset = placeholder.baselineOffset;
    const rect = rects[index]?.rect;
    if (baselineOffset === undefined || rect === undefined) {
      return false;
    }
    const [left, top, right, bottom] = rect;
    const line = lines.find(
      (candidate) =>
        placeholder.offset >= candidate.startIndex &&
        placeholder.offset < candidate.endIndex &&
        top !== undefined &&
        Math.abs(top + baselineOffset - candidate.baseline) <=
          STABLE_STRUT_BOX_EPSILON,
    );
    if (line === undefined) return false;
    const lineTop =
      line.baseline - (placeholderOnly ? line.ascent : strutBox.ascent);
    const lineBottom =
      line.baseline + (placeholderOnly ? line.descent : strutBox.descent);
    return (
      left !== undefined &&
      top !== undefined &&
      right !== undefined &&
      bottom !== undefined &&
      [left, top, right, bottom].every(Number.isFinite) &&
      right >= left &&
      bottom >= top &&
      Number.isFinite(lineTop) &&
      Number.isFinite(lineBottom) &&
      lineTop >= -PLACEHOLDER_ONLY_STRUT_ROUNDING_TOLERANCE &&
      lineBottom <=
        paragraphHeight + PLACEHOLDER_ONLY_STRUT_ROUNDING_TOLERANCE &&
      top >= lineTop - PLACEHOLDER_ONLY_STRUT_ROUNDING_TOLERANCE &&
      bottom <= lineBottom + PLACEHOLDER_ONLY_STRUT_ROUNDING_TOLERANCE &&
      top >= -PLACEHOLDER_ONLY_STRUT_ROUNDING_TOLERANCE &&
      bottom <= paragraphHeight + PLACEHOLDER_ONLY_STRUT_ROUNDING_TOLERANCE &&
      Math.abs(top + baselineOffset - line.baseline) <= STABLE_STRUT_BOX_EPSILON
    );
  });
}

/**
 * Authoritative per-line box metrics for a stable-recipe paragraph.
 *
 * This implements the backend-neutral line-box contract of
 * `ParagraphLineMetricStyle`: eligible paragraphs report script-independent
 * boxes derived from the backend's own strut geometry, anchored at the line's
 * real baseline, with `height === fontSize * heightMultiplier`.
 *
 * CanvasKit 0.41.1's forced strut keeps line height, advance and baseline
 * identical across scripts, but `getLineMetrics()` still reports the natural
 * per-line ascent/descent of the tallest font covering that line. A CJK
 * fallback glyph would otherwise leak its metrics into the line box consumed
 * by caret, hit-test and selection geometry. The strut box is therefore the
 * metric authority for eligible paragraphs.
 */
export function deriveStableLineStrutBox(
  paragraph: ParagraphGeometry,
  canvasKit: CanvasKit,
  lines: readonly LineMetrics[],
  recipe: ParagraphLineMetricStyle,
  placeholders: readonly ParagraphPlaceholder[] = Object.freeze([]),
): StableLineStrutBox | undefined {
  let sampledLine: LineMetrics | undefined;
  let sampledRects: readonly RectWithDirection[] | undefined;
  for (const line of lines) {
    if (line.startIndex >= line.endIndex) {
      // A leading hard break has an empty first visual line. It has no range
      // rect of its own, but must not prevent a later source-backed line from
      // establishing the paragraph-wide strut box.
      continue;
    }
    for (const range of textRangesExcludingPlaceholders(line, placeholders)) {
      const rects = paragraph.getRectsForRange(
        range.start,
        range.end,
        canvasKit.RectHeightStyle.Strut,
        canvasKit.RectWidthStyle.Max,
      );
      if (rects.length === 0) {
        continue;
      }
      sampledLine = line;
      sampledRects = rects;
      break;
    }
    if (sampledLine !== undefined) break;
  }
  if (sampledLine === undefined || sampledRects === undefined) {
    // A placeholder-only paragraph has no text range from which CanvasKit can
    // return RectHeightStyle.Strut geometry. Accept native line metrics only
    // when the forced strut already reports the exact recipe extent; mixed
    // glyph paragraphs must continue through the authoritative range-rect path
    // above so fallback-font ascent/descent cannot masquerade as the strut.
    const expectedHeight = recipe.fontSize * recipe.heightMultiplier;
    const placeholderBaseline = placeholders[0]?.baselineOffset;
    if (
      placeholders.length > 0 &&
      placeholderBaseline !== undefined &&
      Number.isFinite(placeholderBaseline) &&
      placeholderBaseline >= 0 &&
      placeholderBaseline <= expectedHeight &&
      placeholders.every(
        (placeholder) =>
          placeholder.baselineOffset !== undefined &&
          Math.abs(placeholder.baselineOffset - placeholderBaseline) <=
            STABLE_STRUT_BOX_EPSILON,
      )
    ) {
      return Object.freeze({
        ascent: placeholderBaseline,
        descent: Math.round(expectedHeight) - placeholderBaseline,
      });
    }
    const placeholderOnlyLine = lines.length === 1 ? lines[0] : undefined;
    if (
      placeholderOnlyLine !== undefined &&
      Number.isFinite(placeholderOnlyLine.ascent) &&
      Number.isFinite(placeholderOnlyLine.descent) &&
      placeholderOnlyLine.ascent >= 0 &&
      placeholderOnlyLine.descent >= 0 &&
      placeholderOnlyLine.ascent + placeholderOnlyLine.descent > 0 &&
      Math.abs(
        placeholderOnlyLine.ascent +
          placeholderOnlyLine.descent -
          expectedHeight,
      ) <= PLACEHOLDER_ONLY_STRUT_ROUNDING_TOLERANCE
    ) {
      const nativeHeight =
        placeholderOnlyLine.ascent + placeholderOnlyLine.descent;
      const scale = Math.round(expectedHeight) / nativeHeight;
      return Object.freeze({
        ascent: placeholderOnlyLine.ascent * scale,
        descent: placeholderOnlyLine.descent * scale,
      });
    }
    return undefined;
  }
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const { rect } of sampledRects) {
    const rectTop = rect[1];
    const rectBottom = rect[3];
    if (
      rectTop === undefined ||
      rectBottom === undefined ||
      !Number.isFinite(rectTop) ||
      !Number.isFinite(rectBottom)
    ) {
      return undefined;
    }
    top = Math.min(top, rectTop);
    bottom = Math.max(bottom, rectBottom);
  }
  const height = bottom - top;
  const expectedHeight = recipe.fontSize * recipe.heightMultiplier;
  if (
    !Number.isFinite(expectedHeight) ||
    expectedHeight <= 0 ||
    Math.abs(height - expectedHeight) > STABLE_STRUT_BOX_EPSILON
  ) {
    // The backend's strut geometry must match the recipe height; a mismatch
    // means the strut is not the line-box authority and the natural
    // derivation is the safe fallback.
    return undefined;
  }
  const baseline = sampledLine.baseline;
  const ascent = baseline - top;
  // SkParagraph advances the line by the whole-pixel rounded strut height and
  // takes the remainder from above the baseline. The canonical box is that
  // native line: it starts at the strut top and ends at the next line origin.
  const descent = Math.round(height) - ascent;
  if (
    !Number.isFinite(baseline) ||
    !Number.isFinite(ascent) ||
    !Number.isFinite(descent) ||
    ascent < 0 ||
    descent < 0 ||
    baseline < top - STABLE_STRUT_BOX_EPSILON ||
    baseline > bottom + STABLE_STRUT_BOX_EPSILON
  ) {
    return undefined;
  }
  return Object.freeze({ ascent, descent });
}

function textRangesExcludingPlaceholders(
  line: LineMetrics,
  placeholders: readonly ParagraphPlaceholder[],
): readonly Readonly<{ readonly start: number; readonly end: number }>[] {
  const ranges: Array<Readonly<{ start: number; end: number }>> = [];
  let cursor = line.startIndex;
  for (const placeholder of placeholders) {
    if (placeholder.offset < line.startIndex) continue;
    if (placeholder.offset >= line.endIndex) break;
    if (cursor < placeholder.offset) {
      ranges.push(Object.freeze({ start: cursor, end: placeholder.offset }));
    }
    cursor = placeholder.offset + 1;
  }
  if (cursor < line.endIndex) {
    ranges.push(Object.freeze({ start: cursor, end: line.endIndex }));
  }
  return Object.freeze(ranges);
}

/**
 * CanvasKit exposes an empty paragraph's extent and alphabetic baseline, but
 * no glyph line. Publish its zero-source insertion line in the normalized
 * artifact so caret and fragmentation retain the same paragraph ownership.
 * Horizontal placement is the declared alignment of a zero-width structure;
 * it is not a glyph measurement or a second paragraph used as a probe.
 */
export function normalizeEmptyParagraphInsertionLine(
  paragraphId: string,
  fontRevision: number,
  paragraph: Pick<
    ParagraphGeometry,
    "getHeight" | "getAlphabeticBaseline" | "getMaxWidth"
  >,
  style: ParagraphStyleSpec | undefined,
): ParagraphLineFragment {
  const height = paragraph.getHeight();
  const baseline = paragraph.getAlphabeticBaseline();
  const width = paragraph.getMaxWidth();
  if (
    !Number.isFinite(height) ||
    height <= 0 ||
    !Number.isFinite(baseline) ||
    baseline < 0 ||
    baseline > height ||
    !Number.isFinite(width) ||
    width < 0
  ) {
    throw new ParagraphLayoutError(
      "CanvasKit returned invalid empty paragraph insertion metrics",
    );
  }
  const rtl = style?.textDirection === "rtl";
  const alignmentOrigins = {
    left: 0,
    right: width,
    center: width / 2,
    start: rtl ? width : 0,
    end: rtl ? 0 : width,
    // A zero-source line has no content to justify; it retains logical start.
    justify: rtl ? width : 0,
  } as const;
  const x = alignmentOrigins[style?.textAlign ?? "start"];
  if (!Number.isFinite(x)) {
    throw new ParagraphLayoutError(
      "CanvasKit empty paragraph insertion requires a valid alignment",
    );
  }
  return Object.freeze({
    paragraphId,
    fontRevision,
    lineIndex: 0,
    startOffset: 0,
    endOffset: 0,
    endExcludingWhitespace: 0,
    endIncludingNewline: 0,
    hardBreak: false,
    x,
    y: 0,
    width: 0,
    height,
    ascent: baseline,
    descent: height - baseline,
    baseline,
  });
}

export function normalizeLineMetrics(
  paragraphId: string,
  fontRevision: number,
  metrics: readonly LineMetrics[],
  indexMap: TextIndexMap,
  strutBox: StableLineStrutBox | undefined,
): readonly ParagraphLineFragment[] {
  try {
    return Object.freeze(
      metrics.map((line) => {
        const ascent = strutBox?.ascent ?? line.ascent;
        const descent = strutBox?.descent ?? line.descent;
        return Object.freeze({
          paragraphId,
          fontRevision,
          lineIndex: line.lineNumber,
          // CanvasKit 0.41.1's JavaScript binding exposes Paragraph indexes in
          // UTF-16, matching addText/getRectsForRange/hit-test. Validate every
          // native boundary before it enters the editor-facing artifact.
          startOffset: normalizeLineOffset(indexMap, line.startIndex),
          endOffset: normalizeLineOffset(indexMap, line.endIndex),
          endExcludingWhitespace: normalizeLineOffset(
            indexMap,
            line.endExcludingWhitespaces,
          ),
          endIncludingNewline: normalizeLineOffset(
            indexMap,
            line.endIncludingNewline,
          ),
          hardBreak: line.isHardBreak,
          x: line.left,
          y: line.baseline - ascent,
          width: line.width,
          // CanvasKit's native `height` is rounded and may also include
          // placeholder leading already reflected by `baseline - ascent`.
          // Pair that top with the authoritative ascent/descent extent so the
          // line rectangle remains inside Paragraph.getHeight(). Under the
          // stable-recipe strut box the extent is the backend's own strut
          // geometry, so fallback-font glyph metrics cannot resize the box.
          height: normalizedLineExtent(line, ascent, descent),
          ascent,
          descent,
          baseline: line.baseline,
        });
      }),
    );
  } catch (cause) {
    throw new ParagraphLayoutError(
      `CanvasKit returned invalid UTF-16 line metrics for paragraph ${paragraphId}`,
      { cause },
    );
  }
}

function normalizedLineExtent(
  line: LineMetrics,
  ascent: number,
  descent: number,
): number {
  const height = ascent + descent;
  if (!Number.isFinite(height) || height < 0) {
    throw new RangeError(
      `CanvasKit line ${line.lineNumber} has an invalid ascent/descent extent`,
    );
  }
  return height;
}

function normalizeLineOffset(indexMap: TextIndexMap, offset: number): number {
  return indexMap.snapToGrapheme(offset, "strict");
}
